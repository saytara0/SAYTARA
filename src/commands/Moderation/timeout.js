import { SlashCommandBuilder, PermissionFlagsBits } from 'discord.js';
import { successEmbed } from '../../utils/embeds.js';
import { logger } from '../../utils/logger.js';
import { TitanBotError, ErrorTypes } from '../../utils/errorHandler.js';
import { InteractionHelper } from '../../utils/interactionHelper.js';
import { ModerationService } from '../../services/moderation/moderationService.js';

const durationChoices = [
    { name: "5 minutes", value: 5 },
    { name: "10 minutes", value: 10 },
    { name: "30 minutes", value: 30 },
    { name: "1 hour", value: 60 },
    { name: "6 hours", value: 360 },
    { name: "1 day", value: 1440 },
    { name: "1 week", value: 10080 },
];

export default {
    data: new SlashCommandBuilder()
        .setName("تايم")
        .setDescription("Timeout a user for a specific duration.")
        .addUserOption((option) =>
            option
                .setName("target")
                .setDescription("User to timeout")
                .setRequired(true),
        )
        .addIntegerOption(
            (option) =>
                option
                    .setName("duration")
                    .setDescription("Duration of the timeout")
                    .setRequired(true)
                    .addChoices(...durationChoices),
        )
        .addStringOption((option) =>
            option.setName("reason").setDescription("Reason for the timeout"),
        )
        .setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers),
    category: "moderation",

    async execute(interaction, config, client) {
        const deferSuccess = await InteractionHelper.safeDefer(interaction);
        if (!deferSuccess) {
            logger.warn(`Timeout interaction defer failed`, {
                userId: interaction.user.id,
                guildId: interaction.guildId,
                commandName: 'تايم',
            });
            return;
        }

        const targetUser = interaction.options.getUser("target");
        const member = interaction.options.getMember("target");
        const rawDuration = interaction._isPrefixCommand
            ? interaction.options.get("duration")
            : interaction.options.getInteger("duration");
        const reason = interaction.options.getString("reason") || "No reason provided";

        // Prefix format: 30s, 1m, 2h, 1d, 1w.
        // Slash commands continue to use the existing duration choices (minutes).
        let durationMs;
        let durationDisplay;
        if (interaction._isPrefixCommand) {
            const match = String(rawDuration || "").trim().match(/^(\\d+)\\s*(s|m|h|d|w)$/i);
            if (!match) {
                await InteractionHelper.safeEditReply(interaction, {
                    content: "❌ اكتب المدة بالشكل الصحيح: \`30s\` للثواني، \`1m\` للدقيقة، \`2h\` للساعات، \`1d\` لليوم، \`1w\` للأسبوع.",
                });
                return;
            }

            const amount = Number(match[1]);
            const unit = match[2].toLowerCase();
            const unitMs = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };
            durationMs = amount * unitMs[unit];
            const unitNames = { s: "ثانية", m: "دقيقة", h: "ساعة", d: "يوم", w: "أسبوع" };
            durationDisplay = `${amount} ${unitNames[unit]}`;

            if (!Number.isSafeInteger(durationMs) || durationMs < 1000 || durationMs > 28 * 24 * 60 * 60 * 1000) {
                await InteractionHelper.safeEditReply(interaction, {
                    content: "❌ المدة لازم تكون ثانية واحدة على الأقل، وبحد أقصى 28 يوم.",
                });
                return;
            }
        } else {
            const durationMinutes = rawDuration;
            durationMs = durationMinutes * 60 * 1000;
            durationDisplay = durationChoices.find((c) => c.value === durationMinutes)?.name || `${durationMinutes} minutes`;
        }

        if (!targetUser) {
            throw new TitanBotError(
                'Missing target user',
                ErrorTypes.USER_INPUT,
                'You must specify a user to timeout.',
                { subtype: 'invalid_user' },
            );
        }

        if (targetUser.id === interaction.user.id) {
            throw new TitanBotError(
                "Cannot timeout self",
                ErrorTypes.VALIDATION,
                "You cannot timeout yourself.",
            );
        }
        if (targetUser.id === client.user.id) {
            throw new TitanBotError(
                "Cannot timeout bot",
                ErrorTypes.VALIDATION,
                "You cannot timeout the bot.",
            );
        }
        if (!member) {
            throw new TitanBotError(
                "Target not found",
                ErrorTypes.USER_INPUT,
                "The target user is not currently in this server.",
            );
        }

        const result = await ModerationService.timeoutUser({
            guild: interaction.guild,
            member,
            moderator: interaction.member,
            durationMs,
            reason,
        });

        await InteractionHelper.safeEditReply(interaction, {
            embeds: [
                successEmbed(
                    `⏳ **Timed out** ${targetUser.tag} for ${durationDisplay}.`,
                    `**Reason:** ${reason}\n**Case ID:** #${result.caseId}`,
                ),
            ],
        });
    },
};
