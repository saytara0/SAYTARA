
import { PermissionFlagsBits, ModalBuilder, TextInputBuilder, TextInputStyle, ActionRowBuilder } from 'discord.js';
import { getTemporaryChannelInfo } from '../../../utils/database.js';

async function execute(interaction, client, args) {
    
        const [channelId] = args;
        const channel = interaction.guild.channels.cache.get(channelId);

        if (!channel) {
            return interaction.reply({
                content: '❌ الروم مش موجود.',
                ephemeral: true
            });
        }

        const info = await getTemporaryChannelInfo(
            client,
            interaction.guild.id,
            channelId
        );

        if (!info || info.ownerId !== interaction.user.id) {
            return interaction.reply({
                content: '❌ التحكم متاح لصاحب الروم فقط.',
                ephemeral: true
            });
        }

        const action = interaction.customId.split(':')[0];
        const everyone = interaction.guild.roles.everyone;
        const overwrite = channel.permissionOverwrites.cache.get(everyone.id);

        try {
            if (action === 'voice_lock') {
                const locked = overwrite?.deny.has(PermissionFlagsBits.Connect) ?? false;

                await channel.permissionOverwrites.edit(everyone.id, {
                    Connect: locked ? null : false
                });

                return interaction.reply({
                    content: locked ? '🔓 تم فتح الروم.' : '🔒 تم قفل الروم.',
                    ephemeral: true
                });
            }

            if (action === 'voice_hide') {
                const hidden = overwrite?.deny.has(PermissionFlagsBits.ViewChannel) ?? false;

                await channel.permissionOverwrites.edit(everyone.id, {
                    ViewChannel: hidden ? null : false
                });

                if (!hidden) {
                    await channel.permissionOverwrites.edit(info.ownerId, {
                        ViewChannel: true
                    });
                }

                return interaction.reply({
                    content: hidden ? '👁️ الروم أصبح ظاهرًا.' : '🙈 تم إخفاء الروم.',
                    ephemeral: true
                });
            }

            const modalTypes = {
                voice_rename: {
                    title: 'Rename Voice Room',
                    label: 'New room name',
                    placeholder: 'Enter the new room name',
                    customId: 'voice_modal_rename'
                },
                voice_limit: {
                    title: 'Set Voice Limit',
                    label: 'Member limit (0-99)',
                    placeholder: 'Enter a number from 0 to 99',
                    customId: 'voice_modal_limit'
                },
                voice_kick: {
                    title: 'Kick Member',
                    label: 'Member ID or mention',
                    placeholder: 'Enter member ID or mention',
                    customId: 'voice_modal_kick'
                }
            };

            const config = modalTypes[action];

            if (!config) {
                return interaction.reply({
                    content: '❌ الأمر غير معروف.',
                    ephemeral: true
                });
            }

            const modal = new ModalBuilder()
                .setCustomId(`${config.customId}:${channelId}`)
                .setTitle(config.title);

            const input = new TextInputBuilder()
                .setCustomId('value')
                .setLabel(config.label)
                .setPlaceholder(config.placeholder)
                .setStyle(TextInputStyle.Short)
                .setRequired(true)
                .setMaxLength(action === 'voice_rename' ? 100 : 25);

            modal.addComponents(
                new ActionRowBuilder().addComponents(input)
            );

            await interaction.showModal(modal);

        } catch (error) {
            console.error('Voice control error:', error);

            if (!interaction.replied && !interaction.deferred) {
                await interaction.reply({
                    content: '❌ حصل خطأ أثناء تنفيذ الأمر. تأكد من صلاحيات البوت.',
                    ephemeral: true
                });
            }
        }
    }
export default [
    'voice_lock',
    'voice_hide',
    'voice_rename',
    'voice_limit',
    'voice_kick'
].map(name => ({
    name,
    execute
}));

