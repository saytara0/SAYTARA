import { Events } from "discord.js";
import { logger, startupLog } from "../utils/logger.js";
import config from "../config/application.js";
import { reconcileReactionRoleMessages } from "../services/reactionRoleService.js";
import { reconcileTicketPanels, reconcileVerificationPanels, reconcileReactionRolePanelHealth } from "../services/panelHealthService.js";
import { reconcileLevelRoles } from "../services/leveling/levelRoleSyncService.js";
import { initRiffyAfterReady } from "../services/music/riffySetup.js";

export default {
  name: Events.ClientReady,
  once: true,

  async execute(client) {
    try {
      client.user.setPresence(config.bot.presence);

      // Post the server rules announcement once. Detect the existing post by its visible text.
      const rulesChannelId = "1551908230136074371";
      const rulesChannel = await client.channels.fetch(rulesChannelId).catch(() => null);

      if (rulesChannel?.isTextBased() && rulesChannel.messages) {
        try {
          const recentMessages = await rulesChannel.messages.fetch({ limit: 100 });
          const alreadyPosted = recentMessages.some(
            (message) =>
              message.author.id === client.user.id &&
              message.content.includes("قوانين السيرفر") &&
              message.content.includes("SAYTARA EDITS")
          );

          if (!alreadyPosted) {
            const rulesMessage = `@everyone
🎬・قوانين السيرفر

01・الاحترام أولًا 🤝
احترم الجميع، وممنوع الإهانة أو إثارة المشاكل.

02・ممنوع السبام 🚫
ممنوع تكرار الرسائل أو المنشنات بدون داعٍ.

03・احترم شغل غيرك 🎞️
ممنوع سرقة الأديتس أو نسب شغل غيرك لنفسك.

04・كل حاجة في مكانها 📂
انشر الأديتس والموارد في القنوات المخصصة ليها.

05・ممنوع الإعلانات 🔗
ممنوع الترويج بدون إذن الإدارة.

06・احترم الإدارة 🛡️
التزم بالقوانين وتعليمات المشرفين.

━━━━━━━━━━━━━━━━━━

⚠️ مخالفة القوانين ممكن تؤدي إلى تحذير أو ميوت أو باند.

🖤 Keep Editing. Stay Creative. SAYTARA EDITS`;

            await rulesChannel.send({
              content: rulesMessage,
              allowedMentions: { parse: ["everyone"] },
            });
            startupLog("Posted the one-time server rules announcement.");
          } else {
            startupLog("Server rules announcement already exists; skipping repost.");
          }
        } catch (error) {
          logger.error("Could not post the one-time server rules announcement:", error);
        }
      } else {
        logger.warn(`Rules channel ${rulesChannelId} was not found or is not a text channel.`);
      }

      startupLog(`Ready! Logged in as ${client.user.tag}`);
      startupLog(`Serving ${client.guilds.cache.size} guild(s)`);
      startupLog(`Loaded ${client.commands.size} commands`);

      if (client.config?.features?.music) {
        initRiffyAfterReady(client);
      }

      const reconciliationSummary = await reconcileReactionRoleMessages(client);
      startupLog(
        `Reaction role reconciliation: scanned ${reconciliationSummary.scannedMessages}, removed ${reconciliationSummary.removedMessages}, errors ${reconciliationSummary.errors}`
      );

      const ticketPanelSummary = await reconcileTicketPanels(client);
      startupLog(
        `Ticket panel health: scanned ${ticketPanelSummary.scannedGuilds} guilds, healthy ${ticketPanelSummary.healthyPanels}, deleted ${ticketPanelSummary.deletedPanels}, missing channel ${ticketPanelSummary.missingChannels}, recovered ${ticketPanelSummary.recoveredIds}, errors ${ticketPanelSummary.errors}`
      );

      const verificationPanelSummary = await reconcileVerificationPanels(client);
      startupLog(
        `Verification panel health: scanned ${verificationPanelSummary.scannedGuilds} guilds, healthy ${verificationPanelSummary.healthyPanels}, deleted ${verificationPanelSummary.deletedPanels}, missing channel ${verificationPanelSummary.missingChannels}, recovered ${verificationPanelSummary.recoveredIds}, errors ${verificationPanelSummary.errors}`
      );

      const reactionRolePanelSummary = await reconcileReactionRolePanelHealth(client);
      startupLog(
        `Reaction role panel health: scanned ${reactionRolePanelSummary.scannedPanels} panels, healthy ${reactionRolePanelSummary.healthyPanels}, deleted ${reactionRolePanelSummary.deletedPanels}, missing channel ${reactionRolePanelSummary.missingChannels}, recovered ${reactionRolePanelSummary.recoveredIds}, errors ${reactionRolePanelSummary.errors}`
      );

      const levelRoleSummary = await reconcileLevelRoles(client);
      startupLog(
        `Level role sync: scanned ${levelRoleSummary.scannedGuilds} guilds, pruned ${levelRoleSummary.prunedRewardEntries} stale rewards, re-awarded ${levelRoleSummary.rolesReAwarded} roles, errors ${levelRoleSummary.errors}`
      );
    } catch (error) {
      logger.error("Error in ready event:", error);
    }
  },
};