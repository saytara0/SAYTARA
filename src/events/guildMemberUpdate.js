import { Events, AuditLogEvent } from 'discord.js';
import { logEvent, EVENT_TYPES } from '../services/loggingService.js';
import { logger } from '../utils/logger.js';

export default {
  name: Events.GuildMemberUpdate,
  once: false,

  async execute(oldMember, newMember) {
    try {
      if (!newMember.guild) return;

      const addedRoles = newMember.roles.cache.filter(role => !oldMember.roles.cache.has(role.id));
      const removedRoles = oldMember.roles.cache.filter(role => !newMember.roles.cache.has(role.id));
      if (addedRoles.size || removedRoles.size) {
        const audit = await newMember.guild.fetchAuditLogs({ type: AuditLogEvent.MemberRoleUpdate, limit: 5 }).catch(() => null);
        const entry = audit?.entries?.find(item => item.target?.id === newMember.id && Date.now() - item.createdTimestamp < 10000);
        const actor = entry?.executor;
        await logEvent({ client: newMember.client, guildId: newMember.guild.id, eventType: EVENT_TYPES.ROLE_UPDATE, data: { title: 'Member roles updated', quoted: false, userId: newMember.id, lines: [
          `**Member:** ${newMember.user} (${newMember.user.tag})`,
          `**Added roles:** ${addedRoles.size ? addedRoles.map(role => role.toString()).join(', ') : 'None'}`,
          `**Removed roles:** ${removedRoles.size ? removedRoles.map(role => role.name).join(', ') : 'None'}`,
          `**Action by:** ${actor ? `${actor} (${actor.tag || actor.username})` : 'Unknown (audit log unavailable)'}`,
          `**Reason:** ${entry?.reason || 'Not provided in Discord audit log'}`,
        ] }});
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