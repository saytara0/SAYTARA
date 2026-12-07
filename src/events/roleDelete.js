import { Events, AuditLogEvent } from 'discord.js';
import { logEvent, EVENT_TYPES } from '../services/loggingService.js';
import { logger } from '../utils/logger.js';
import { buildRoleAuditLines } from '../utils/logging/logEmbeds.js';

export default {
  name: Events.GuildRoleDelete,
  once: false,

  async execute(role) {
    try {
      if (!role.guild) return;

      const audit = await role.guild.fetchAuditLogs({ type: AuditLogEvent.RoleDelete, limit: 5 }).catch(() => null);
      const entry = audit?.entries?.find(item => item.target?.id === role.id && Date.now() - item.createdTimestamp < 10000);
      const lines = [...buildRoleAuditLines(role, { includeMemberCount: true }),
        `**Deleted by:** ${entry?.executor ? `${entry.executor} (${entry.executor.tag || entry.executor.username})` : 'Unknown'}`,
        `**Reason:** ${entry?.reason || 'Not provided in Discord audit log'}`,
      ];

      await logEvent({
        client: role.client,
        guildId: role.guild.id,
        eventType: EVENT_TYPES.ROLE_DELETE,
        data: {
          title: 'Role Deleted',
          headline: `**${role.name}** was deleted`,
          lines,
        },
      });

    } catch (error) {
      logger.error('Error in roleDelete event:', error);
    }
  }
};