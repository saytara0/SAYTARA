import {
    ChannelType,
    PermissionFlagsBits,
    EmbedBuilder,
    ActionRowBuilder,
    ButtonBuilder,
    ButtonStyle,
    AuditLogEvent
} from 'discord.js';
import {
    getJoinToCreateConfig,
    getTemporaryChannelInfo,
    registerTemporaryChannel,
    unregisterTemporaryChannel,
    saveJoinToCreateConfig,
    formatChannelName
} from '../utils/database.js';
import { sanitizeInput } from '../utils/validation.js';
import { logger } from '../utils/logger.js';
import { handleMusicVoiceState } from '../services/music/musicVoiceState.js';
import { logEvent, EVENT_TYPES } from '../services/loggingService.js';

const channelCreationCooldown = new Map();
const VOICE_CREATE_COOLDOWN_MS = 2000;
const DEFAULT_VOICE_BITRATE = 64000;
const MAX_VOICE_BITRATE = 384000;
const MIN_VOICE_BITRATE = 8000;
const MAX_CHANNEL_NAME_LENGTH = 100;
const FALLBACK_CHANNEL_NAME = 'Voice Room';
const MAX_TRACKED_COOLDOWNS = 10000;

export default {
    name: 'voiceStateUpdate',
    async execute(oldState, newState, client) {
        if (newState.member.user.bot) return;

        const guildId = newState.guild.id;
        const userId = newState.member.id;
        const cooldownKey = `${guildId}-${userId}`;
        cleanupCooldownEntries();

        try {
            await logVoiceStateChange(oldState, newState, client);
            const config = await getJoinToCreateConfig(client, guildId);

            // Enforce owner-managed blocks whenever someone enters a temporary room.
            if (newState.channelId && config.temporaryChannels?.[newState.channelId]) {
                const tempInfo = config.temporaryChannels[newState.channelId];
                const blockedIds = Array.isArray(tempInfo.blockedUserIds) ? tempInfo.blockedUserIds : [];
                if (blockedIds.includes(userId)) {
                    await newState.member.voice.disconnect('Blocked by the temporary voice room owner').catch(() => {});
                    await newState.member.send('⛔ صاحب الروم مانعك من دخول الروم الصوتي ده. مش هتقدر تدخل إلا لما يعملك Unblock.').catch(() => {});
                    return;
                }
            }

            if (!config.enabled || config.triggerChannels.length === 0) {
                return;
            }

            if (!oldState.channel && newState.channel) {
                await handleVoiceJoin(client, newState, config);
            }

            if (oldState.channel && !newState.channel) {
                await handleVoiceLeave(client, oldState, config);
            }

            if (oldState.channel && newState.channel && oldState.channel.id !== newState.channel.id) {
                await handleVoiceMove(client, oldState, newState, config);
            }

        } catch (error) {
            logger.error(`Error in voiceStateUpdate for guild ${guildId}:`, error);
        }

        async function handleVoiceJoin(client, state, config) {
            const { channel, member } = state;

            if (!config.triggerChannels.includes(channel.id)) {
                return;
            }

            const now = Date.now();
            if (channelCreationCooldown.has(cooldownKey)) {
                const lastCreation = channelCreationCooldown.get(cooldownKey);
if (now - lastCreation < VOICE_CREATE_COOLDOWN_MS) {
                    logger.warn(`User ${member.id} is on cooldown for channel creation`);
                    return;
                }
            }

            const existingTempChannel = Object.keys(config.temporaryChannels || {}).find(
                tempChannelId => {
                    const tempInfo = config.temporaryChannels[tempChannelId];
                    return tempInfo && tempInfo.ownerId === member.id;
                }
            );

            if (existingTempChannel) {
                const tempChannel = state.guild.channels.cache.get(existingTempChannel);
                if (tempChannel) {
                    try {
                        await member.voice.setChannel(tempChannel);
                        return;
                    } catch (error) {
                        logger.warn(`Failed to move user ${member.id} to existing channel ${existingTempChannel}:`, error);
                    }
                }
            }

            if (member.voice.channel?.id !== channel.id) {
                return;
            }
            

            channelCreationCooldown.set(cooldownKey, now);
            trimCooldownMapIfNeeded();

            await createTemporaryChannel(client, state, config);
        }

        async function handleVoiceLeave(client, state, config) {
            const { channel, member } = state;

            const tempChannelInfo = await getTemporaryChannelInfo(client, state.guild.id, channel.id);
            
            if (!tempChannelInfo) {
                return;
            }

            if (channel.members.size === 0) {
                await deleteTemporaryChannel(client, channel, state.guild.id);
            }
            // Keep the previous owner recorded when they leave. Members can claim
            // the room with the Take Ownership button while the owner is absent.
        }

        async function handleVoiceMove(client, oldState, newState, config) {
            if (oldState.channel) {
                const tempChannelInfo = await getTemporaryChannelInfo(client, oldState.guild.id, oldState.channel.id);
                
                if (tempChannelInfo) {
                    if (oldState.channel.members.size === 0) {
                        await deleteTemporaryChannel(client, oldState.channel, oldState.guild.id);
                    }
                    // Ownership stays with the leaver until another member claims it.
                }
            }

            if (config.triggerChannels.includes(newState.channel.id) && 
                !config.triggerChannels.includes(oldState.channel?.id)) {
                await handleVoiceJoin(client, newState, config);
            }
        }

        async function createTemporaryChannel(client, state, config) {
            const { channel: triggerChannel, member, guild } = state;

            try {
                const me = guild.members.me;
                if (!me) {
                    logger.warn(`Bot member cache unavailable while creating temporary channel in guild ${guild.id}`);
                    channelCreationCooldown.delete(cooldownKey);
                    return;
                }

                const triggerPermissions = triggerChannel.permissionsFor(me);
                if (!triggerPermissions?.has([PermissionFlagsBits.ManageChannels, PermissionFlagsBits.MoveMembers, PermissionFlagsBits.Connect])) {
                    logger.warn(`Missing required permissions for temporary channel creation in guild ${guild.id} (trigger channel ${triggerChannel.id})`);
                    channelCreationCooldown.delete(cooldownKey);
                    return;
                }

                const channelOptions = config.channelOptions?.[triggerChannel.id] || {};
                const nameTemplate = channelOptions.nameTemplate || config.channelNameTemplate || "{username}'s Room";
                const ownerProfile = config.ownerProfiles?.[member.id] || {};
                
                let userLimit = ownerProfile.userLimit ?? channelOptions.userLimit ?? config.userLimit ?? 0;
                const bitrate = clampVoiceBitrate(ownerProfile.bitrate ?? channelOptions.bitrate ?? config.bitrate ?? DEFAULT_VOICE_BITRATE);

                userLimit = Math.max(0, Math.min(99, userLimit || 0));

                logger.info(`Creating temporary channel for user ${member.id} with user limit: ${userLimit}`);

                const existingChannels = guild.channels.cache.filter(c =>
                    c.parentId === triggerChannel.parentId &&
                    c.name.startsWith(triggerChannel.name)
                ).size;

                let finalName;

                if ( /\{(?:username|user_tag|userTag|displayName|display_name|guild_name|guildName|channel_name|channelName)\}/.test(nameTemplate) ) {
                    finalName = formatChannelName(nameTemplate, {
                        username: member.displayName,
                        userTag: member.user.tag,
                        displayName: member.displayName,
                        guildName: guild.name,
                        channelName: triggerChannel.name
                    });
                } else {
                    finalName = `${triggerChannel.name} ${existingChannels + 1}`;
                }

                // A returning owner gets the last name they set, not a fresh template name.
                // Always generate the room name from the member's current server display name.
                // ownerProfile.customName could contain a stale auto-generated username from an older bot version.
                const channelName = sanitizeVoiceChannelName(finalName);

                if (!member.voice?.channel || member.voice.channel.id !== triggerChannel.id) {
                    logger.debug(`Member ${member.id} no longer in trigger channel ${triggerChannel.id}, aborting temporary channel creation`);
                    channelCreationCooldown.delete(cooldownKey);
                    return;
                }

                const tempChannel = await guild.channels.create({
                    name: channelName,
type: ChannelType.GuildVoice,
                    parent: triggerChannel.parentId,
userLimit: userLimit === 0 ? undefined : userLimit,
                    bitrate: bitrate,
                    permissionOverwrites: [
                        {
                            id: member.id,
                            allow: ['ViewChannel', 'Connect', 'Speak', 'PrioritySpeaker'],
                            deny: ['MoveMembers']
                        },
                        {
                            id: guild.id,
                            allow: ['Speak', ...(!(ownerProfile.locked || ownerProfile.hidden) ? ['Connect'] : []), ...(!ownerProfile.hidden ? ['ViewChannel'] : [])],
                            deny: ['MoveMembers', ...(ownerProfile.locked || ownerProfile.hidden ? ['Connect'] : []), ...(ownerProfile.hidden ? ['ViewChannel'] : [])]
                        },
                        ...(Array.isArray(ownerProfile.trustedUserIds) ? ownerProfile.trustedUserIds : []).filter(id => id !== member.id).map(id => ({
                            id,
                            allow: ['ViewChannel', 'Connect', 'Speak'],
                            deny: []
                        })),
                        ...(Array.isArray(ownerProfile.blockedUserIds) ? ownerProfile.blockedUserIds : []).filter(id => id !== member.id).map(id => ({
                            id,
                            allow: [],
                            deny: ['ViewChannel', 'Connect']
                        }))
                    ]
                });

                await registerTemporaryChannel(client, guild.id, tempChannel.id, member.id, triggerChannel.id);

                // Keep the active channel metadata in sync with the persistent owner profile.
                const refreshedConfig = await getJoinToCreateConfig(client, guild.id);
                refreshedConfig.temporaryChannels[tempChannel.id] = {
                    ...(refreshedConfig.temporaryChannels[tempChannel.id] || {}),
                    ownerId: member.id,
                    triggerChannelId: triggerChannel.id,
                    customName: channelName,
                    trustedUserIds: Array.isArray(ownerProfile.trustedUserIds) ? [...ownerProfile.trustedUserIds] : [],
                    blockedUserIds: Array.isArray(ownerProfile.blockedUserIds) ? [...ownerProfile.blockedUserIds] : [],
                    locked: Boolean(ownerProfile.locked),
                    hidden: Boolean(ownerProfile.hidden),
                    userLimit,
                    bitrate
                };
                await saveJoinToCreateConfig(client, guild.id, refreshedConfig);

                if (member.voice?.channel?.id === triggerChannel.id) {
                    await member.voice.setChannel(tempChannel);
                } else {
                    logger.debug(`Skipped moving ${member.id} to temporary channel ${tempChannel.id} because voice state changed`);
                }
                
// Send the configurable control message in the temporary voice channel chat
try {
    const messageSettings = config.controlMessage || {};
    const fillMessage = (value) => String(value || '')
        .replaceAll('{owner}', member.toString())
        .replaceAll('{owner_name}', member.displayName)
        .replaceAll('{server}', guild.name)
        .replaceAll('{channel}', tempChannel.name);
    const embedColor = /^#[0-9a-fA-F]{6}$/.test(messageSettings.color || '') ? messageSettings.color : '#8B5CF6';
    const welcomeEmbed = new EmbedBuilder()
        .setColor(embedColor)
        .setTitle(fillMessage(messageSettings.title || '🎧 SAYTARA | Temporary Voice').slice(0, 256))
        .setDescription(fillMessage(messageSettings.description || 'أهلاً {owner} في رومك الصوتي!\nاستخدم الأزرار بالأسفل للتحكم في الروم.').slice(0, 4000))
        .setFooter({ text: fillMessage(messageSettings.footer || 'SAYTARA Voice System').slice(0, 2048) })
        .setTimestamp();
    const imageUrl = String(messageSettings.imageUrl || '').trim();
    if (imageUrl.startsWith('https://') || imageUrl.startsWith('http://')) welcomeEmbed.setImage(imageUrl);
    
const row1 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
        .setCustomId(`voice_lock:${tempChannel.id}`)
        .setLabel('Lock / Unlock')
        .setEmoji('🔒')
        .setStyle(ButtonStyle.Secondary),

    new ButtonBuilder()
        .setCustomId(`voice_hide:${tempChannel.id}`)
        .setLabel('Hide / Show')
        .setEmoji('👁️')
        .setStyle(ButtonStyle.Secondary),

    new ButtonBuilder()
        .setCustomId(`voice_rename:${tempChannel.id}`)
        .setLabel('Rename')
        .setEmoji('✏️')
        .setStyle(ButtonStyle.Primary)
);

const row2 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
        .setCustomId(`voice_limit:${tempChannel.id}`)
        .setLabel('Set Limit')
        .setEmoji('👥')
        .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
        .setCustomId(`voice_bitrate:${tempChannel.id}`)
        .setLabel('Bitrate')
        .setEmoji('🎚️')
        .setStyle(ButtonStyle.Secondary)
);

const row3 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
        .setCustomId(`voice_transfer:${tempChannel.id}`)
        .setLabel('Transfer Owner')
        .setEmoji('👑')
        .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
        .setCustomId(`voice_trust:${tempChannel.id}`)
        .setLabel('Trust')
        .setEmoji('🛡️')
        .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
        .setCustomId(`voice_untrust:${tempChannel.id}`)
        .setLabel('Untrust')
        .setEmoji('🚫')
        .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
        .setCustomId(`voice_take_ownership:${tempChannel.id}`)
        .setLabel('Take Ownership')
        .setEmoji('👑')
        .setStyle(ButtonStyle.Success)
);

const row4 = new ActionRowBuilder().addComponents(
    new ButtonBuilder()
        .setCustomId(`voice_block:${tempChannel.id}`)
        .setLabel('Block')
        .setEmoji('⛔')
        .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
        .setCustomId(`voice_unblock:${tempChannel.id}`)
        .setLabel('Unblock')
        .setEmoji('✅')
        .setStyle(ButtonStyle.Success)
);

await tempChannel.send({
    embeds: [welcomeEmbed],
    components: [row1, row2, row3, row4]
});

    logger.info(`Welcome message sent in voice channel ${tempChannel.id}`);

} catch (error) {
    logger.error(`Failed to send welcome message in voice channel ${tempChannel.id}:`, error);
}


                logger.info(`Created temporary voice channel ${tempChannel.name} (${tempChannel.id}) for user ${member.user.tag} in guild ${guild.name} with user limit ${userLimit}`);

            } catch (error) {
                logger.error(`Failed to create temporary channel for user ${member.user.tag} in guild ${guild.name}:`, error);
                
                channelCreationCooldown.delete(cooldownKey);
                
                try {
                    await member.send({
                        content: `❌ Failed to create your temporary voice channel. Please contact a server administrator.`
                    });
                } catch (dmError) {
                    logger.debug(`Unable to send temporary channel failure DM to user ${member.id}:`, dmError);
                }
            }
        }

        async function deleteTemporaryChannel(client, channel, guildId) {
            try {
                // Snapshot owner settings before the temporary channel record is removed.
                const config = await getJoinToCreateConfig(client, guildId);
                const tempInfo = config.temporaryChannels?.[channel.id];
                if (tempInfo?.ownerId) {
                    const ownerId = tempInfo.ownerId;
                    const everyoneOverwrite = channel.permissionOverwrites.cache.get(guildId);
                    const trustedUserIds = new Set(Array.isArray(tempInfo.trustedUserIds) ? tempInfo.trustedUserIds : []);
                    const blockedUserIds = new Set(Array.isArray(tempInfo.blockedUserIds) ? tempInfo.blockedUserIds : []);

                    for (const overwrite of channel.permissionOverwrites.cache.values()) {
                        if (overwrite.id === guildId || overwrite.id === ownerId) continue;
                        if (overwrite.deny.has(PermissionFlagsBits.Connect)) {
                            blockedUserIds.add(overwrite.id);
                            trustedUserIds.delete(overwrite.id);
                        } else if (overwrite.allow.has(PermissionFlagsBits.Connect)) {
                            trustedUserIds.add(overwrite.id);
                            blockedUserIds.delete(overwrite.id);
                        }
                    }

                    config.ownerProfiles ||= {};
                    config.ownerProfiles[ownerId] = {
                        ...(config.ownerProfiles[ownerId] || {}),
                        customName: channel.name,
                        trustedUserIds: [...trustedUserIds],
                        blockedUserIds: [...blockedUserIds],
                        locked: Boolean(everyoneOverwrite?.deny.has(PermissionFlagsBits.Connect)),
                        hidden: Boolean(everyoneOverwrite?.deny.has(PermissionFlagsBits.ViewChannel)),
                        userLimit: channel.userLimit || 0,
                        bitrate: channel.bitrate
                    };
                    await saveJoinToCreateConfig(client, guildId, config);
                }

                await unregisterTemporaryChannel(client, guildId, channel.id);

                await channel.delete('Temporary voice channel - empty');

                logger.info(`Deleted temporary voice channel ${channel.name} (${channel.id}) in guild ${channel.guild.name}`);

            } catch (error) {
                logger.error(`Failed to delete temporary channel ${channel.id}:`, error);
            }
        }

        async function transferChannelOwnership(client, channel, guildId, newOwnerId) {
            try {
                const config = await getJoinToCreateConfig(client, guildId);
                const tempChannelInfo = config.temporaryChannels[channel.id];
                
                if (!tempChannelInfo) return;

                const previousOwnerId = tempChannelInfo.ownerId;
                config.temporaryChannels[channel.id].ownerId = newOwnerId;
                await client.db.set(`guild:${guildId}:jointocreate`, config);

                await channel.permissionOverwrites.edit(newOwnerId, {
                    ViewChannel: true, Connect: true, Speak: true, PrioritySpeaker: true, MoveMembers: false
                });
                await channel.permissionOverwrites.edit(previousOwnerId, {
                    ViewChannel: null, Connect: null, Speak: null, PrioritySpeaker: null, MoveMembers: false
                });

                const newOwner = await channel.guild.members.fetch(newOwnerId);
                if (newOwner) {
                    const channelOptions = config.channelOptions?.[tempChannelInfo.triggerChannelId] || {};
                    const nameTemplate = channelOptions.nameTemplate || config.channelNameTemplate;
                    
                    const newChannelName = sanitizeVoiceChannelName(formatChannelName(nameTemplate, {
                        username: newOwner.displayName,
                        userTag: newOwner.user.tag,
                        displayName: newOwner.displayName,
                        guildName: channel.guild.name,
                        channelName: channel.guild.channels.cache.get(tempChannelInfo.triggerChannelId)?.name || 'Voice Channel'
                    }));

                    await channel.setName(newChannelName);
                }

                logger.info(`Transferred ownership of temporary channel ${channel.id} to user ${newOwnerId}`);

            } catch (error) {
                logger.error(`Failed to transfer ownership of channel ${channel.id}:`, error);
            }
        }

        if (client.config?.features?.music) {
            handleMusicVoiceState(client, oldState, newState).catch((error) => {
                logger.error('Music voice state handler error:', error);
            });
        }
    }
};

async function logVoiceStateChange(oldState, newState, client) {
    const guild = newState.guild || oldState.guild; const member = newState.member || oldState.member;
    if (!guild || !member) return;
    let eventType = null; let actionLabel = ''; let auditType = null;
    if (!oldState.channel && newState.channel) { eventType = EVENT_TYPES.VOICE_JOIN; actionLabel = 'Joined voice channel'; }
    else if (oldState.channel && !newState.channel) { eventType = EVENT_TYPES.VOICE_LEAVE; actionLabel = 'Left voice channel'; auditType = AuditLogEvent.MemberDisconnect; }
    else if (oldState.channel && newState.channel && oldState.channelId !== newState.channelId) { eventType = EVENT_TYPES.VOICE_MOVE; actionLabel = 'Moved voice channel'; auditType = AuditLogEvent.MemberMove; }
    if (!eventType) return;
    let executor = member.user; let reason = eventType === EVENT_TYPES.VOICE_JOIN ? 'Joined by themselves' : 'Left by themselves';
    if (auditType) {
      const logs = await guild.fetchAuditLogs({ type: auditType, limit: 5 }).catch(() => null);
      const entry = logs?.entries?.find(item => item.target?.id === member.id && Date.now() - item.createdTimestamp < 10000);
      if (entry) { executor = entry.executor || executor; reason = entry.reason || (auditType === AuditLogEvent.MemberDisconnect ? 'Disconnected by moderator (no reason supplied)' : 'Moved by moderator (no reason supplied)'); }
    }
    await logEvent({ client, guildId: guild.id, eventType, data: { title: actionLabel, quoted: false, userId: member.id, lines: [
      `**Member:** ${member.user} (${member.user.tag})`,
      `**From:** ${oldState.channel ? `${oldState.channel} (${oldState.channel.name})` : 'Not connected'}`,
      `**To:** ${newState.channel ? `${newState.channel} (${newState.channel.name})` : 'Not connected'}`,
      `**Action by:** ${executor ? `${executor} (${executor.tag || executor.username})` : 'Unknown'}`,
      `**Reason:** ${reason}`,
    ] }});
}

function sanitizeVoiceChannelName(inputName) {
    const safeName = sanitizeInput(String(inputName || ''), MAX_CHANNEL_NAME_LENGTH)
        .replace(/[\r\n\t]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    return safeName || FALLBACK_CHANNEL_NAME;
}

function clampVoiceBitrate(value) {
    const parsed = Number(value);
    if (!Number.isFinite(parsed)) {
        return DEFAULT_VOICE_BITRATE;
    }

    return Math.max(MIN_VOICE_BITRATE, Math.min(MAX_VOICE_BITRATE, Math.floor(parsed)));
}

function cleanupCooldownEntries() {
    const now = Date.now();
    for (const [key, timestamp] of channelCreationCooldown.entries()) {
        if (now - timestamp >= VOICE_CREATE_COOLDOWN_MS) {
            channelCreationCooldown.delete(key);
        }
    }
}

function trimCooldownMapIfNeeded() {
    if (channelCreationCooldown.size <= MAX_TRACKED_COOLDOWNS) {
        return;
    }

    const entries = [...channelCreationCooldown.entries()].sort((a, b) => a[1] - b[1]);
    const removeCount = channelCreationCooldown.size - MAX_TRACKED_COOLDOWNS;
    for (let index = 0; index < removeCount; index += 1) {
        channelCreationCooldown.delete(entries[index][0]);
    }
}
