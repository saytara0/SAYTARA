import { getTemporaryChannelInfo, getJoinToCreateConfig, saveJoinToCreateConfig } from '../../utils/database.js';
import { sanitizeInput } from '../../utils/validation.js';
import { logEvent, EVENT_TYPES } from '../../services/loggingService.js';

function extractMemberId(value) {
    return value.match(/^<@!?(\d+)>$/)?.[1] || value.trim();
}

async function execute(interaction, client, args) {
    const [channelId] = args;
    const channel = interaction.guild?.channels.cache.get(channelId);

    if (!channel || !interaction.guild) {
        return interaction.reply({ content: '❌ الروم مش موجود.', ephemeral: true });
    }

    const info = await getTemporaryChannelInfo(client, interaction.guild.id, channelId);
    if (!info || info.ownerId !== interaction.user.id) {
        return interaction.reply({ content: '❌ التحكم متاح لصاحب الروم فقط.', ephemeral: true });
    }

    const value = interaction.fields.getTextInputValue('value').trim();
    const customId = interaction.customId.split(':')[0];

    try {
        if (customId === 'voice_modal_rename') {
            const name = sanitizeInput(value, 100).replace(/[\r\n\t]/g, ' ').replace(/\s+/g, ' ').trim();
            if (!name) return interaction.reply({ content: '❌ اكتب اسم صحيح للروم.', ephemeral: true });
            await channel.setName(name);
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: 'Voice room renamed', quoted: false, lines: [`**Room:** ${channel}`, `**New name:** ${name}`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Room owner changed the room name'] } });
            return interaction.reply({ content: `✅ تم تغيير اسم الروم إلى **${name}**.`, ephemeral: true });
        }

        if (customId === 'voice_modal_limit') {
            if (!/^\d{1,2}$/.test(value) || Number(value) > 99) {
                return interaction.reply({ content: '❌ اكتب رقم من 0 إلى 99. الرقم 0 يعني بدون حد.', ephemeral: true });
            }
            const limit = Number(value);
            await channel.setUserLimit(limit);
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: 'Voice room limit changed', quoted: false, lines: [`**Room:** ${channel}`, `**New limit:** ${limit === 0 ? 'Unlimited' : limit}`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Room owner changed the user limit'] } });
            return interaction.reply({ content: limit === 0 ? '✅ تم إزالة حد الأعضاء.' : `✅ الحد الأقصى للروم أصبح ${limit} أعضاء.`, ephemeral: true });
        }

        if (customId === 'voice_modal_bitrate') {
            if (!/^\d{1,3}$/.test(value)) {
                return interaction.reply({ content: '❌ اكتب رقم Bitrate صحيح.', ephemeral: true });
            }
            const bitrateKbps = Number(value);
            const maxBitrateKbps = [96, 128, 256, 384][interaction.guild.premiumTier] || 96;
            if (bitrateKbps < 8 || bitrateKbps > maxBitrateKbps) {
                return interaction.reply({ content: `❌ السيرفر بيدعم Bitrate من 8 إلى ${maxBitrateKbps} kbps حسب مستوى الـ Boost الحالي.`, ephemeral: true });
            }

            const bitrate = bitrateKbps * 1000;
            await channel.setBitrate(bitrate);

            const config = await getJoinToCreateConfig(client, interaction.guild.id);
            config.temporaryChannels ||= {};
            config.ownerProfiles ||= {};
            const current = config.temporaryChannels[channelId];
            if (current && current.ownerId === interaction.user.id) {
                current.bitrate = bitrate;
            }
            config.ownerProfiles[interaction.user.id] = {
                ...(config.ownerProfiles[interaction.user.id] || {}),
                bitrate
            };
            await saveJoinToCreateConfig(client, interaction.guild.id, config);

            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: 'Voice room bitrate changed', quoted: false, lines: [`**Room:** ${channel}`, `**New bitrate:** ${bitrateKbps} kbps`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Room owner changed the voice bitrate'] } });
            return interaction.reply({ content: `🎵 تم تغيير جودة الصوت إلى **${bitrateKbps} kbps** بنجاح.`, ephemeral: true });
        }

        if (customId === 'voice_modal_transfer') {
            const memberId = extractMemberId(value);
            if (!/^\d{17,20}$/.test(memberId)) return interaction.reply({ content: '❌ اكتب ID صحيح أو اعمل منشن للعضو.', ephemeral: true });
            if (memberId === interaction.user.id) return interaction.reply({ content: '❌ أنت بالفعل صاحب الروم.', ephemeral: true });
            const newOwner = await interaction.guild.members.fetch(memberId).catch(() => null);
            if (!newOwner || newOwner.voice.channelId !== channelId) {
                return interaction.reply({ content: '❌ لازم العضو يكون موجود داخل نفس الروم الصوتي.', ephemeral: true });
            }

            const config = await getJoinToCreateConfig(client, interaction.guild.id);
            const current = config.temporaryChannels?.[channelId];
            if (!current || current.ownerId !== interaction.user.id) {
                return interaction.reply({ content: '❌ ملكية الروم اتغيرت بالفعل. افتح اللوحة من جديد.', ephemeral: true });
            }

            current.ownerId = newOwner.id;
            current.trustedUserIds = Array.isArray(current.trustedUserIds) ? current.trustedUserIds.filter(id => id !== newOwner.id && id !== interaction.user.id) : [];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(newOwner.id, {
                ViewChannel: true, Connect: true, Speak: true, PrioritySpeaker: true, MoveMembers: false
            });
            await channel.permissionOverwrites.edit(interaction.user.id, {
                ViewChannel: null, Connect: null, Speak: null, PrioritySpeaker: null, MoveMembers: false
            });
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_OWNER_TRANSFER, data: { title: 'Voice room ownership transferred', quoted: false, lines: [`**Room:** ${channel}`, `**Previous owner:** <@${interaction.user.id}>`, `**New owner:** <@${newOwner.id}>`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Owner transferred the room using the voice panel'] } });
            return interaction.reply({ content: `👑 تم نقل ملكية الروم إلى <@${newOwner.id}> بنجاح.`, ephemeral: true });
        }

        if (customId === 'voice_modal_trust' || customId === 'voice_modal_untrust') {
            const memberId = extractMemberId(value);
            if (!/^\d{17,20}$/.test(memberId)) return interaction.reply({ content: '❌ اكتب ID صحيح أو اعمل منشن للعضو.', ephemeral: true });
            if (memberId === info.ownerId) return interaction.reply({ content: '❌ صاحب الروم مش محتاج Trust.', ephemeral: true });
            const member = await interaction.guild.members.fetch(memberId).catch(() => null);
            if (!member) return interaction.reply({ content: '❌ العضو مش موجود في السيرفر.', ephemeral: true });

            const config = await getJoinToCreateConfig(client, interaction.guild.id);
            const current = config.temporaryChannels?.[channelId];
            if (!current || current.ownerId !== interaction.user.id) {
                return interaction.reply({ content: '❌ ملكية الروم اتغيرت بالفعل. افتح اللوحة من جديد.', ephemeral: true });
            }
            const trusted = new Set(Array.isArray(current.trustedUserIds) ? current.trustedUserIds : []);

            if (customId === 'voice_modal_trust') {
                trusted.add(memberId);
                current.trustedUserIds = [...trusted];
                await saveJoinToCreateConfig(client, interaction.guild.id, config);
                await channel.permissionOverwrites.edit(memberId, { ViewChannel: true, Connect: true });
                await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: 'Member trusted in voice room', quoted: false, userId: memberId, lines: [`**Room:** ${channel}`, `**Member:** <@${memberId}>`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Trusted by room owner'] } });
                return interaction.reply({ content: `🛡️ تم إعطاء <@${memberId}> صلاحية Trust. يقدر يدخل حتى والروم مقفول.`, ephemeral: true });
            }

            trusted.delete(memberId);
            current.trustedUserIds = [...trusted];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(memberId, { Connect: null, ViewChannel: null });
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: 'Voice room trust removed', quoted: false, userId: memberId, lines: [`**Room:** ${channel}`, `**Member:** <@${memberId}>`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Trust removed by room owner'] } });
            return interaction.reply({ content: `🚫 تم إلغاء Trust عن <@${memberId}>.`, ephemeral: true });
        }

        return interaction.reply({ content: '❌ النموذج غير معروف.', ephemeral: true });
    } catch (error) {
        console.error('Voice control modal error:', error);
        return interaction.reply({ content: '❌ حصل خطأ أثناء تنفيذ التعديل. تأكد من صلاحيات البوت.', ephemeral: true });
    }
}

export default [
    { name: 'voice_modal_rename', execute },
    { name: 'voice_modal_limit', execute },
    { name: 'voice_modal_bitrate', execute },
    { name: 'voice_modal_transfer', execute },
    { name: 'voice_modal_trust', execute },
    { name: 'voice_modal_untrust', execute }
];
