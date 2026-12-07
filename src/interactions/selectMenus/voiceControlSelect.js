import { getTemporaryChannelInfo, getJoinToCreateConfig, saveJoinToCreateConfig } from '../../utils/database.js';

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

    const targetId = interaction.values?.[0];
    if (!targetId || targetId === interaction.user.id) {
        return interaction.update({ content: '❌ اختار عضو تاني غيرك.', components: [] });
    }
    const target = await interaction.guild.members.fetch(targetId).catch(() => null);
    if (!target) return interaction.update({ content: '❌ العضو مش موجود في السيرفر.', components: [] });

    const action = interaction.customId.split(':')[0];
    const config = await getJoinToCreateConfig(client, interaction.guild.id);
    const current = config.temporaryChannels?.[channelId];
    if (!current || current.ownerId !== interaction.user.id) {
        return interaction.update({ content: '❌ ملكية الروم اتغيرت. افتح اللوحة من جديد.', components: [] });
    }

    try {
        if (action === 'voice_select_transfer') {
            current.ownerId = target.id;
            current.trustedUserIds = Array.isArray(current.trustedUserIds)
                ? current.trustedUserIds.filter(id => id !== target.id && id !== interaction.user.id)
                : [];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(target.id, {
                ViewChannel: true, Connect: true, Speak: true, PrioritySpeaker: true, MoveMembers: false
            });
            await channel.permissionOverwrites.edit(interaction.user.id, {
                ViewChannel: null, Connect: null, Speak: null, PrioritySpeaker: null, MoveMembers: false
            });
            return interaction.update({
                content: `👑 تم نقل ملكية الروم إلى <@${target.id}> بنجاح.`,
                components: []
            });
        }

        const trusted = new Set(Array.isArray(current.trustedUserIds) ? current.trustedUserIds : []);
        const blocked = new Set(Array.isArray(current.blockedUserIds) ? current.blockedUserIds : []);

        if (action === 'voice_select_block') {
            if (target.id === current.ownerId) {
                return interaction.update({ content: '❌ مينفعش تعمل Block لنفسك كصاحب الروم.', components: [] });
            }
            blocked.add(target.id);
            trusted.delete(target.id);
            current.blockedUserIds = [...blocked];
            current.trustedUserIds = [...trusted];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(target.id, { ViewChannel: false, Connect: false });
            if (target.voice.channelId === channelId) {
                await target.voice.disconnect('Blocked by the temporary voice room owner').catch(() => {});
            }
            return interaction.update({ content: `⛔ تم عمل Block لـ <@${target.id}>. مش هيقدر يدخل الروم إلا لما تعمل Unblock.`, components: [] });
        }

        if (action === 'voice_select_unblock') {
            blocked.delete(target.id);
            current.blockedUserIds = [...blocked];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(target.id, trusted.has(target.id)
                ? { ViewChannel: true, Connect: true }
                : { ViewChannel: null, Connect: null });
            return interaction.update({ content: `✅ تم عمل Unblock لـ <@${target.id}>. يقدر يدخل الروم تاني.`, components: [] });
        }

        if (action === 'voice_select_trust') {
            if (blocked.has(target.id)) {
                return interaction.update({ content: '❌ العضو معمول له Block. اعمله Unblock الأول.', components: [] });
            }
            if (target.id === current.ownerId) {
                return interaction.update({ content: '❌ صاحب الروم مش محتاج Trust.', components: [] });
            }
            trusted.add(target.id);
            current.trustedUserIds = [...trusted];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(target.id, { ViewChannel: true, Connect: true });
            return interaction.update({
                content: `🛡️ تم إعطاء <@${target.id}> صلاحية Trust. يقدر يدخل حتى والروم مقفول.`,
                components: []
            });
        }

        if (action === 'voice_select_untrust') {
            trusted.delete(target.id);
            current.trustedUserIds = [...trusted];
            await saveJoinToCreateConfig(client, interaction.guild.id, config);
            await channel.permissionOverwrites.edit(target.id, { Connect: null, ViewChannel: null });
            return interaction.update({ content: `🚫 تم إلغاء Trust عن <@${target.id}>.`, components: [] });
        }

        return interaction.update({ content: '❌ اختيار غير معروف.', components: [] });
    } catch (error) {
        console.error('Voice member select error:', error);
        return interaction.update({ content: '❌ حصل خطأ أثناء تنفيذ الاختيار.', components: [] });
    }
}

export default [
    { name: 'voice_select_transfer', execute },
    { name: 'voice_select_trust', execute },
    { name: 'voice_select_untrust', execute },
    { name: 'voice_select_block', execute },
    { name: 'voice_select_unblock', execute }
];
