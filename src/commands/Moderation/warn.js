import { SlashCommandBuilder, PermissionFlagsBits, PermissionsBitField, ChannelType, MessageFlags } from 'discord.js';
import { createEmbed, errorEmbed, successEmbed, infoEmbed, warningEmbed } from '../../utils/embeds.js';
import { logModerationAction } from '../../utils/moderation.js';
import { logger } from '../../utils/logger.js';
import { WarningService } from '../../services/moderation/warningService.js';
import { ModerationService } from '../../services/moderation/moderationService.js';
import { TitanBotError, ErrorTypes } from '../../utils/errorHandler.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
export default {
    data: new SlashCommandBuilder()
        .setName("warn")
        .setDescription("Warn a user")
        .addUserOption((o) =>
            o
                .setName("target")
                .setRequired(true)
                .setDescription("User to warn"),
        )
        .addStringOption((o) =>
            o
                .setName("reason")
                .setRequired(true)
                .setDescription("Reason for the warning"),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    category: "moderation",

    async execute(interaction, config, client) {
        const deferSuccess = await InteractionHelper.safeDefer(interaction);
        if (!deferSuccess) {
            logger.warn(`Warn interaction defer failed`, {
                userId: interaction.user.id,
                guildId: interaction.guildId,
                commandName: 'warn'
            });
            return;
        }

        const target = interaction.options.getUser("target");
        const member = interaction.options.getMember("target");
        const reason = interaction.options.getString("reason");
        const moderator = interaction.user;
        const guildId = interaction.guildId;

        if (!target) {
            throw new TitanBotError(
                'Missing target user',
                ErrorTypes.USER_INPUT,
                'You must specify a user to warn.',
                { subtype: 'invalid_user' },
            );
        }

        if (!reason) {
            throw new TitanBotError(
                'Missing warning reason',
                ErrorTypes.VALIDATION,
                'You must provide a reason for the warning.',
                { subtype: 'missing_required' },
            );
        }

        if (!member) {
            throw new TitanBotError(
                "Target not found",
                ErrorTypes.USER_INPUT,
                "The target user is not currently in this server."
            );
        }

        ModerationService.assertModerationHierarchy(interaction.member, member, 'warn');

        const { id, totalCount } = await WarningService.addWarning({
            guildId,
            userId: target.id,
            moderatorId: moderator.id,
            reason,
            timestamp: Date.now()
        });

        await logModerationAction({
            client,
            guild: interaction.guild,
            event: {
                action: "User Warned",
                target: `${target.tag} (${target.id})`,
                executor: `${moderator.tag} (${moderator.id})`,
                reason,
                metadata: {
                    userId: target.id,
                    moderatorId: moderator.id,
                    totalWarns: totalCount,
                    warningNumber: totalCount,
                    warningId: id
                }
            }
        });

        let escalationMessage = 'No automatic punishment.';
        const escalationReason = `Automatic escalation after warning #${totalCount}. Original reason: ${reason}`;

        try {
            if (totalCount === 2) {
                await ModerationService.timeoutUser({
                    guild: interaction.guild,
                    member,
                    moderator: interaction.member,
                    durationMs: 30 * 60 * 1000,
                    reason: escalationReason
                });
                escalationMessage = 'Timeout applied automatically: **30 minutes**.';
            } else if (totalCount === 3) {
                await ModerationService.timeoutUser({
                    guild: interaction.guild,
                    member,
                    moderator: interaction.member,
                    durationMs: 5 * 60 * 60 * 1000,
                    reason: escalationReason
                });
                escalationMessage = 'Timeout applied automatically: **5 hours**.';
            } else if (totalCount >= 4) {
                await ModerationService.kickUser({
                    guild: interaction.guild,
                    member,
                    moderator: interaction.member,
                    reason: escalationReason
                });
                escalationMessage = 'Member was **kicked** automatically.';
            }
        } catch (escalationError) {
            logger.error('Automatic warning escalation failed', {
                guildId,
                userId: target.id,
                warningNumber: totalCount,
                error: escalationError
            });
            escalationMessage = `Automatic punishment could not be applied: ${escalationError?.message || 'Unknown error'}`;
        }

        await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                successEmbed(
                    `⚠️ **Warned** ${target.tag}`,
                    `**Reason:** ${reason}\n**Total Warns:** ${totalCount}\n**Automatic action:** ${escalationMessage}`,
                ),
            ],
        });
    }
};