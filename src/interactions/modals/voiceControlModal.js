import { getTemporaryChannelInfo } from '../../utils/database.js';
import { sanitizeInput } from '../../utils/validation.js';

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

    try {
        if (interaction.customId.startsWith('voice_modal_rename:')) {
            const name = sanitizeInput(value, 100).replace(/[\\r\\n\\t]/g, ' ').replace(/\\s+/g, ' ').trim();
            if (!name) {
                return interaction.reply({ content: '❌ اكتب اسم صحيح للروم.', ephemeral: true });
            }
            await channel.setName(name);
            return interaction.reply({ content: `✅ تم تغيير اسم الروم إلى **${name}**.`, ephemeral: true });
        }

        if (interaction.customId.startsWith('voice_modal_limit:')) {
            if (!/^\\d{1,2}$/.test(value) || Number(value) > 99) {
                return interaction.reply({ content: '❌ اكتب رقم من 0 إلى 99. الرقم 0 يعني بدون حد.', ephemeral: true });
            }
            const limit = Number(value);
            await channel.setUserLimit(limit);
            return interaction.reply({ content: limit === 0 ? '✅ تم إزالة حد الأعضاء.' : `✅ الحد الأقصى للروم أصبح ${limit} أعضاء.`, ephemeral: true });
        }

        if (interaction.customId.startsWith('voice_modal_kick:')) {
            const memberId = value.match(/^<@!?(\\d+)>$/)?.[1] || value;
            if (!/^\\d{17,20}$/.test(memberId)) {
                return interaction.reply({ content: '❌ اكتب ID صحيح أو اعمل منشن للعضو.', ephemeral: true });
            }
            const member = await interaction.guild.members.fetch(memberId).catch(() => null);
            if (!member || member.voice.channelId !== channelId) {
                return interaction.reply({ content: '❌ العضو مش موجود في رومك الصوتي.', ephemeral: true });
            }
            if (member.id === info.ownerId) {
                return interaction.reply({ content: '❌ مينفعش تطرد نفسك من الروم.', ephemeral: true });
            }
            await member.voice.disconnect('Removed by temporary voice room owner');
            return interaction.reply({ content: `✅ تم إخراج <@${member.id}> من الروم.`, ephemeral: true });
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
    { name: 'voice_modal_kick', execute }
];
