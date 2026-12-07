import { Events, AuditLogEvent, EmbedBuilder, PermissionFlagsBits } from 'discord.js';
import { logEvent, EVENT_TYPES } from '../services/loggingService.js';
import { logger } from '../utils/logger.js';
import { getGuildConfig } from '../services/config/guildConfig.js';

export default {
  name: Events.GuildMemberUpdate,
  once: false,

  async execute(oldMember, newMember) {
    try {
      if (!newMember.guild) return;

      // Announce only when a member starts boosting the server.
      if (!oldMember.premiumSince && newMember.premiumSince) {
        const config = await getGuildConfig(newMember.client, newMember.guild.id);
        if (config.boostChannelId) {
          const channel = await newMember.guild.channels.fetch(config.boostChannelId).catch(() => null);
          const permissions = channel?.isTextBased?.() ? channel.permissionsFor(newMember.guild.members.me) : null;
          if (permissions?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.EmbedLinks])) {
            const template = config.boostMessage || 'شكراً {user} على دعمك لسيرفر {server}! ❤️\nدعمك بيفرق معانا وبيساعد مجتمعنا يكبر ويقدم الأفضل. نورت عيلة SAYTARA! 🚀';
            const description = template
              .replaceAll('{user}', newMember.toString())
              .replaceAll('{username}', newMember.user.username)
              .replaceAll('{server}', newMember.guild.name);
            const avatar = newMember.user.displayAvatarURL({ extension: 'png', size: 512 });
            const embed = new EmbedBuilder()
              .setColor(0xb91c1c)
              .setAuthor({ name: 'SAYTARA BOOST • شكراً لدعمك' })
              .setTitle('🚀 عضو جديد دعم SAYTARA!')
              .setDescription(description)
              .setThumbnail(avatar)
              .setFooter({ text: 'SAYTARA COMMUNITY' })
              .setTimestamp();
            await channel.send({ embeds: [embed], allowedMentions: { users: [newMember.id] } });
          }
        }
      }

      const addedRoles = newMember.roles.cache.filter(role => !oldMember.roles.cache.has(role.id));
      const removedRoles = oldMember.roles.cache.filter(role => !newMember.roles.cache.has(role.id));
      if (addedRoles.size || removedRoles.size) {
        const audit = await newMember.guild.fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 5 }).catch(() => null);
        const entry = audit?.entries?.find(item => item.target?.id === newMember.id && Date.now() - item.createdTimestamp < 10000);
        // When the bot applies a role, the audit-log executor is the bot.
        // Our command reason records the real moderator, so prefer that identity.
        const reasonText = entry?.reason || 'Not provided in Discord audit log';
        const reasonActorMatch = reasonText.match(/(?:Added|Removed) by (.+?) \((\d{17,20})\)$/i);
        const actorTag = reasonActorMatch?.[1] || entry?.executor?.tag || entry?.executor?.username || null;
        const actorUser = reasonActorMatch?.[2]
          ? await newMember.client.users.fetch(reasonActorMatch[2]).catch(() => null)
          : entry?.executor || null;
        const actorAvatar = actorUser?.displayAvatarURL({ extension: 'png', size: 128 }) || null;
        const roleChanges = [
          ...(addedRoles.size ? addedRoles.map(role => `🟢 ${role}`) : []),
          ...(removedRoles.size ? removedRoles.map(role => `🔴 ${role}`) : []),
        ];
        await logEvent({
          client: newMember.client,
          guildId: newMember.guild.id,
          eventType: EVENT_TYPES.ROLE_UPDATE,
          data: {
            title: addedRoles.size && removedRoles.size
              ? '🎭 Member Roles Updated'
              : addedRoles.size ? '➕ Role Added' : '➖ Role Removed',
            headline: `**${newMember.displayName}** — ${newMember.user.tag}`,
            quoted: false,
            userId: newMember.id,
            thumbnail: newMember.user.displayAvatarURL({ extension: 'png', size: 256 }),
            author: actorUser ? {
              name: `Action by ${actorUser.tag || actorUser.username}`,
              iconURL: actorAvatar || actorUser.displayAvatarURL({ extension: 'png', size: 128 }),
            } : actorTag ? { name: `Action by ${actorTag}` } : { name: 'Action by Unknown' },
            footer: actorUser
              ? { text: `Moderator: ${actorUser.tag || actorUser.username}`, iconURL: actorAvatar || undefined }
              : { text: 'Role moderation log' },
            lines: [
              `**Member:** ${newMember.user} (${newMember.user.tag})`,
              `**Changes:** ${roleChanges.join('\\n') || 'No role changes'}`,
              `**Action by:** ${actorTag || (entry?.executor ? entry.executor.tag || entry.executor.username : 'Unknown (audit log unavailable)')}`,
              `**Reason:** ${reasonText}`,
            ],
          },
        });
      }

      if (oldMember.nickname !== newMember.nickname) {
        const nicknameAudit = await newMember.guild.fetchAuditLogs({ type: AuditLogEvent.MemberUpdate, limit: 5 }).catch(() => null);
        const nicknameEntry = nicknameAudit?.entries?.find(item => item.target?.id === newMember.id && Date.now() - item.createdTimestamp < 10000);
        await logEvent({
          client: newMember.client,
          guildId: newMember.guild.id,
          eventType: EVENT_TYPES.MEMBER_NAME_CHANGE,
          data: {
            title: 'Nickname changed',
            lines: [
              `**User:** ${newMember.user.toString()} (${newMember.user.tag})`,
              `**ID:** \`${newMember.user.id}\``,
              `**Before:** ${oldMember.nickname || '*(no nickname)*'}`,
              `**After:** ${newMember.nickname || '*(no nickname)*'}`,
              `**Action by:** ${nicknameEntry?.executor ? `${nicknameEntry.executor} (${nicknameEntry.executor.tag || nicknameEntry.executor.username})` : 'Unknown'}`,
              `**Reason:** ${nicknameEntry?.reason || 'Not provided in Discord audit log'}`,
            ],
            thumbnail: newMember.user.displayAvatarURL({ dynamic: true }),
            userId: newMember.user.id,
          }
        });

        return;
      }

    } catch (error) {
      logger.error('Error in guildMemberUpdate event:', error);
    }
  }
};