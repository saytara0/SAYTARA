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
        if (action === 'voice_select_trust') {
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
    { name: 'voice_select_untrust', execute }
];
