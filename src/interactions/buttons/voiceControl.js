import { PermissionFlagsBits, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder, UserSelectMenuBuilder } from 'discord.js';
import { getTemporaryChannelInfo } from '../../utils/database.js';
import { logEvent, EVENT_TYPES } from '../../services/loggingService.js';

async function execute(interaction, client, args) {
    const [channelId] = args;
    const channel = interaction.guild?.channels.cache.get(channelId);

    if (!channel) {
        return interaction.reply({ content: '❌ الروم مش موجود.', ephemeral: true });
    }

    const info = await getTemporaryChannelInfo(client, interaction.guild.id, channelId);
    if (!info) {
        return interaction.reply({ content: '❌ بيانات الروم مش موجودة.', ephemeral: true });
    }

    const action = interaction.customId.split(':')[0];

    if (action === 'voice_take_ownership') {
        const claimant = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
        if (!claimant || claimant.voice.channelId !== channelId) {
            return interaction.reply({ content: '❌ لازم تكون داخل الروم عشان تستلم ملكيته.', ephemeral: true });
        }
        const currentOwner = await interaction.guild.members.fetch(info.ownerId).catch(() => null);
        if (currentOwner?.voice.channelId === channelId) {
            return interaction.reply({ content: '❌ صاحب الروم لسه موجود، مينفعش تاخد الملكية دلوقتي.', ephemeral: true });
        }
        const { getJoinToCreateConfig, saveJoinToCreateConfig } = await import('../../utils/database.js');
        const config = await getJoinToCreateConfig(client, interaction.guild.id);
        const current = config.temporaryChannels?.[channelId];
        if (!current || current.ownerId !== info.ownerId) {
            return interaction.reply({ content: '❌ حد استلم ملكية الروم بالفعل. جرب تاني.', ephemeral: true });
        }
        current.ownerId = interaction.user.id;
        current.trustedUserIds = Array.isArray(current.trustedUserIds)
            ? current.trustedUserIds.filter(id => id !== interaction.user.id)
            : [];
        await saveJoinToCreateConfig(client, interaction.guild.id, config);
        await channel.permissionOverwrites.edit(interaction.user.id, {
            ViewChannel: true, Connect: true, Speak: true, PrioritySpeaker: true, MoveMembers: false
        });
        await channel.permissionOverwrites.edit(info.ownerId, {
            ViewChannel: null, Connect: null, Speak: null, PrioritySpeaker: null, MoveMembers: false
        });
        await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_OWNER_TRANSFER, data: { title: 'Voice room ownership claimed', quoted: false, lines: [`**Room:** ${channel}`, `**New owner:** <@${interaction.user.id}>`, `**Action by:** <@${interaction.user.id}>`, '**Reason:** Claimed ownership using the voice panel'] } });
        return interaction.reply({ content: `👑 <@${interaction.user.id}> استلم ملكية الروم!`, ephemeral: false });
    }

    if (action === 'voice_transfer' || action === 'voice_trust' || action === 'voice_untrust' || action === 'voice_block' || action === 'voice_unblock') {
        if (info.ownerId !== interaction.user.id) {
            return interaction.reply({ content: '❌ التحكم متاح لصاحب الروم فقط.', ephemeral: true });
        }
        const select = new UserSelectMenuBuilder()
            .setCustomId(`voice_select_${action.replace('voice_', '')}:${channelId}`)
            .setPlaceholder(
                action === 'voice_transfer' ? 'اختار المالك الجديد' :
                action === 'voice_trust' ? 'اختار العضو اللي هتعمله Trust' :
                action === 'voice_untrust' ? 'اختار العضو اللي هتلغي عنه Trust' :
                action === 'voice_block' ? 'اختار العضو اللي هتمنعه من دخول الروم' : 'اختار العضو اللي هتلغي عنه Block'
            )
            .setMinValues(1)
            .setMaxValues(1);
        return interaction.reply({
            content: action === 'voice_transfer' ? '👑 اختار العضو اللي هتنقل له ملكية الروم:' :
                action === 'voice_trust' ? '🛡️ اختار عضو من السيرفر عشان تسمح له يدخل والروم مقفول:' :
                action === 'voice_untrust' ? '🚫 اختار العضو اللي عايز تلغي عنه Trust:' :
                action === 'voice_block' ? '⛔ اختار العضو اللي هتمنعه من دخول الروم:' : '✅ اختار العضو اللي هتعمله Unblock:',
            components: [new ActionRowBuilder().addComponents(select)],
            ephemeral: true
        });
    }

    if (info.ownerId !== interaction.user.id) {
        return interaction.reply({ content: '❌ التحكم متاح لصاحب الروم فقط.', ephemeral: true });
    }
    const everyone = interaction.guild.roles.everyone;
    const overwrite = channel.permissionOverwrites.cache.get(everyone.id);

    try {
        if (action === 'voice_lock') {
            const locked = overwrite?.deny.has(PermissionFlagsBits.Connect) ?? false;
            await channel.permissionOverwrites.edit(everyone.id, { Connect: locked ? null : false });
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: locked ? 'Voice room unlocked' : 'Voice room locked', quoted: false, lines: [`**Room:** ${channel}`, `**Action by:** <@${interaction.user.id}>`, `**Reason:** ${locked ? 'Owner unlocked the room' : 'Owner locked the room'}`] } });
            return interaction.reply({ content: locked ? '🔓 تم فتح الروم.' : '🔒 تم قفل الروم. الأعضاء الموثوق بهم ما زال بإمكانهم الدخول.', ephemeral: true });
        }

        if (action === 'voice_hide') {
            const hidden = overwrite?.deny.has(PermissionFlagsBits.ViewChannel) ?? false;
            await channel.permissionOverwrites.edit(everyone.id, { ViewChannel: hidden ? null : false });
            if (!hidden) await channel.permissionOverwrites.edit(info.ownerId, { ViewChannel: true });
            await logEvent({ client, guildId: interaction.guild.id, eventType: EVENT_TYPES.VOICE_ROOM_UPDATE, data: { title: hidden ? 'Voice room shown' : 'Voice room hidden', quoted: false, lines: [`**Room:** ${channel}`, `**Action by:** <@${interaction.user.id}>`, `**Reason:** ${hidden ? 'Owner made the room visible' : 'Owner hid the room'}`] } });
            return interaction.reply({ content: hidden ? '👁️ الروم أصبح ظاهرًا.' : '🙈 تم إخفاء الروم.', ephemeral: true });
        }

        const modalTypes = {
            voice_rename: { title: 'Rename Voice Room', label: 'New room name', placeholder: 'Enter the new room name', customId: 'voice_modal_rename', maxLength: 100 },
            voice_limit: { title: 'Set Voice Limit', label: 'Member limit (0-99)', placeholder: 'Enter a number from 0 to 99', customId: 'voice_modal_limit', maxLength: 2 },
            voice_bitrate: { title: 'Set Voice Bitrate', label: 'Bitrate in kbps (8-384)', placeholder: 'Enter a value from 8 to 384', customId: 'voice_modal_bitrate', maxLength: 3 },

        };

        const config = modalTypes[action];
        if (!config) return interaction.reply({ content: '❌ الأمر غير معروف.', ephemeral: true });

        const modal = new ModalBuilder()
            .setCustomId(`${config.customId}:${channelId}`)
            .setTitle(config.title);

        const input = new TextInputBuilder()
            .setCustomId('value')
            .setLabel(config.label)
            .setPlaceholder(config.placeholder)
            .setStyle(TextInputStyle.Short)
            .setRequired(true)
            .setMaxLength(config.maxLength);

        modal.addComponents(new ActionRowBuilder().addComponents(input));
        await interaction.showModal(modal);
    } catch (error) {
        console.error('Voice control error:', error);
        if (!interaction.replied && !interaction.deferred) {
            await interaction.reply({ content: '❌ حصل خطأ أثناء تنفيذ الأمر. تأكد من صلاحيات البوت.', ephemeral: true });
        }
    }
}

export default [
    'voice_lock', 'voice_hide', 'voice_rename', 'voice_limit', 'voice_bitrate',
    'voice_transfer', 'voice_trust', 'voice_untrust', 'voice_block', 'voice_unblock', 'voice_take_ownership'
].map(name => ({ name, execute }));
