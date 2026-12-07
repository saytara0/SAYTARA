import { handleRolePrefixCommand } from '../utils/rolePrefixCommands.js';
import { handleQuickModerationCommands } from '../utils/quickModerationCommands.js';
import { handleChannelLockCommands } from '../utils/channelLockCommands.js';
import { Events } from 'discord.js';
import { logger } from '../utils/logger.js';
import { getLevelingConfig, getUserLevelData, getLeaderboard, getXpForLevel } from '../services/leveling/leveling.js';
import { addXp } from '../services/leveling/xpSystem.js';
import { checkRateLimit } from '../utils/rateLimiter.js';
import { parsePrefixCommand } from '../utils/prefixParser.js';
import { supportsPrefixExecution, executePrefixCommand, resolvePrefixAccessKey } from '../utils/messageAdapter.js';
import { resolveCommandAlias, resolveSubcommandAlias } from '../config/commands/commandAliases.js';
import { getPrefixRestriction } from '../config/commands/prefixRestrictions.js';
import { getGuildConfig } from '../services/config/guildConfig.js';
import { getCommandPrefix, getBotMessage, isBotOwner, isCommandCategoryEnabled, isMaintenanceMode } from '../config/bot.js';
import { enforceAbuseProtection, formatCooldownDuration } from '../utils/abuseProtection.js';
import { createEmbed } from '../utils/embeds.js';
import { isCommandEnabled } from '../services/commandAccessService.js';
import { startMafiaLobby } from '../services/mafiaGameService.js';
import { startEditBattle, startMindGames, submitEdit, startEditVoting, getSaytaraLeaderboardText, startArabicFilmGame, startArabicImageGame, handleArabicFilmGuess } from '../services/saytaraGamesService.js';
import {
  getCountingGameConfig,
  saveCountingGameConfig,
  isValidCountingMessage,
  recordCorrectCount,
} from '../services/countingGameService.js';

const RANK_COMMAND_CHANNEL_ID = '1579444027957317673';
const RATING_EDITS_CHANNEL_ID = '1551908230136074378';

async function enforceRankCommandChannel(message) {
  if (message.channel.id === RANK_COMMAND_CHANNEL_ID) return true;

  await message.channel.send(
    `❌ أوامر الرانك والليفل متاحة في روم الأوامر فقط: <#${RANK_COMMAND_CHANNEL_ID}>`
  ).catch(() => {});
  return false;
}

const MESSAGE_XP_RATE_LIMIT_ATTEMPTS = 12;
const MESSAGE_XP_RATE_LIMIT_WINDOW_MS = 10000;

export default {
  name: Events.MessageCreate,
  async execute(message, client) {
    try {
      if (message.author.bot || !message.guild) return;

      if (message.channel.id === RATING_EDITS_CHANNEL_ID) {
        await message.react('❌').catch(error => logger.warn('Could not add ❌ reaction in rating-edits:', error));
        await message.react('✅').catch(error => logger.warn('Could not add ✅ reaction in rating-edits:', error));
      }

      logger.debug(`Message received from ${message.author.tag}: ${message.content}`);

      const saytaraGameProcessed = await handleSaytaraGamesCommand(message, client);
      if (saytaraGameProcessed) return;

      const mafiaProcessed = await handleMafiaCommand(message, client);
      if (mafiaProcessed) return;

      const countingProcessed = await handleCountingGame(message, client);
      if (countingProcessed) {
        return;
      }
        const channelLockHandled = await handleChannelLockCommands(message);
      if (channelLockHandled) return;

      const quickModerationHandled = await handleQuickModerationCommands(message, client);
      if (quickModerationHandled) return;

      const shortcutHandled = await handleQuickShortcuts(message, client);
      if (shortcutHandled) return;

      const roleCommandHandled = await handleRolePrefixCommand(message, client);
if (roleCommandHandled) {
    return;
}

      await handlePrefixCommand(message, client);

      await handleLeveling(message, client);
    } catch (error) {
      logger.error('Error in messageCreate event:', error);
    }
  }
};

async function handleQuickShortcuts(message, client) {
  const shortcut = message.content.trim().toLowerCase();
  if (shortcut === 'av') {
    const avatarUrl = message.author.displayAvatarURL({ size: 2048, dynamic: true });
    const embed = createEmbed({ title: `${message.member?.displayName || message.author.username}'s Avatar`, description: `[Open Avatar](${avatarUrl})` })
      .setImage(avatarUrl);
    await message.channel.send({ embeds: [embed] });
    return true;
  }

  if (['rank', 'رانك', 'تقييم', 'تقيم', 'لفل'].includes(shortcut)) {
    if (!(await enforceRankCommandChannel(message))) return true;
    const config = await getLevelingConfig(client, message.guild.id);
    if (!config?.enabled) {
      await message.channel.send('❌ نظام الليفل مش متفعل في السيرفر.');
      return true;
    }

    const data = await getUserLevelData(client, message.guild.id, message.author.id);
    const nextLevelXp = getXpForLevel(data.level + 1);

    // "تقييم" displays the server leaderboard and highlights the member who requested it.
    if (['تقييم', 'تقيم'].includes(shortcut)) {
      const leaderboard = await getLeaderboard(client, message.guild.id, 1000);
      if (leaderboard.length === 0) {
        await message.channel.send('لسه مفيش أعضاء كسبوا XP. ابدأوا النشاط عشان يظهر الترتيب هنا!');
        return true;
      }

      const myRank = leaderboard.findIndex(entry => entry.userId === message.author.id) + 1;
      const rows = await Promise.all(leaderboard.map(async (entry, index) => {
        const member = await message.guild.members.fetch(entry.userId).catch(() => null);
        const name = member ? member.displayName : entry.username;
        const marker = entry.userId === message.author.id ? ' 👈 **أنت**' : '';
        const medal = index === 0 ? '🥇' : index === 1 ? '🥈' : index === 2 ? '🥉' : `#${index + 1}`;
        return `${medal} **${name}** — Level ${entry.level} · ${entry.totalXp} XP${marker}`;
      }));

      const embeds = [];
      for (let i = 0; i < rows.length; i += 20) {
        const chunk = rows.slice(i, i + 20);
        const embed = createEmbed({
          title: i === 0 ? '🏆 ترتيب الليفل في السيرفر' : '🏆 تكملة ترتيب الليفل',
          description: chunk.join('\n'),
          color: 'success'
        });
        if (i === 0) {
          embed.addFields({
            name: 'ترتيبك أنت',
            value: myRank > 0 ? `أنت رقم **#${myRank}** من بين الأعضاء اللي عندهم XP.` : 'لسه معندكش ترتيب — ابعت رسائل واكسب XP.'
          });
        }
        embeds.push(embed);
      }
      // Discord allows at most 10 embeds per message.
      for (let i = 0; i < embeds.length; i += 10) {
        await message.channel.send({ embeds: embeds.slice(i, i + 10) });
      }
      return true;
    }

    // "لفل" shows the caller's level; rank aliases keep the detailed rank card.
    if (shortcut === 'لفل') {
      await message.channel.send({
        embeds: [createEmbed({
          title: `⭐ Level — ${message.member?.displayName || message.author.username}`,
          description: `**الليفل بتاعك:** ${data.level}\n**XP الحالي:** ${data.xp}/${nextLevelXp}\n**إجمالي XP:** ${data.totalXp}`,
          color: 'success'
        }).setThumbnail(message.author.displayAvatarURL({ size: 256, dynamic: true }))]
      });
      return true;
    }

    const leaderboard = await getLeaderboard(client, message.guild.id, 1000);
    const rankIndex = leaderboard.findIndex(entry => entry.userId === message.author.id);
    const rankText = rankIndex >= 0 ? `#${rankIndex + 1}` : 'غير مصنف بعد';
    const progress = Math.max(0, Math.min(100, Math.floor((data.xp / nextLevelXp) * 100)));
    const barLength = 20;
    const filled = Math.round((progress / 100) * barLength);
    const progressBar = '█'.repeat(filled) + '░'.repeat(barLength - filled);
    const embed = createEmbed({
      title: `🏆 Rank — ${message.member?.displayName || message.author.username}`,
      description: `**الترتيب:** ${rankText}\n**Level:** ${data.level}\n**XP:** ${data.xp}/${nextLevelXp}\n**Total XP:** ${data.totalXp}\n\n${progressBar} ${progress}%`,
      color: 'success'
    }).setThumbnail(message.author.displayAvatarURL({ size: 256, dynamic: true }));
    await message.channel.send({ embeds: [embed] });
    return true;
  }
  return false;
}

async function handlePrefixCommand(message, client) {
  try {
    const guildConfig = await getGuildConfig(client, message.guild.id);
    const prefix = guildConfig?.prefix || getCommandPrefix();
    const parsed = parsePrefixCommand(message.content, prefix);
    
    if (!parsed) {
      return; 
    }

    let { commandName, args } = parsed;
    const configuredShortcut = guildConfig?.customShortcuts?.[commandName];
    if (configuredShortcut && configuredShortcut.enabled !== false) {
      if (configuredShortcut.action === 'message') {
        const response = String(configuredShortcut.response || '').replaceAll('{user}', '<@' + message.author.id + '>').replaceAll('{server}', message.guild.name).replaceAll('{channel}', '<#' + message.channel.id + '>');
        if (response) await message.channel.send({ content: response.slice(0, 2000), allowedMentions: { parse: [], repliedUser: false } });
        return;
      }
      if (configuredShortcut.action === 'command' && configuredShortcut.command) {
        commandName = configuredShortcut.command;
        const fixedArgs = Array.isArray(configuredShortcut.args) ? configuredShortcut.args : [];
        args = [...fixedArgs, ...args];
      }
    }
    const musicPrefixShortcut = commandName.toLowerCase();
    const MUSIC_PREFIX_SHORTCUTS = new Set(['leave', 'pause', 'resume', 'skip', 'stop', 'volume']);
    if (MUSIC_PREFIX_SHORTCUTS.has(musicPrefixShortcut)) {
      commandName = 'music';
      args = [musicPrefixShortcut, ...args];
    }

    logger.info(`Prefix command detected: ${commandName}, args: ${args.join(', ')}`);

    const resolvedCommandName = guildConfig?.commandAliasOverrides?.[commandName] || resolveCommandAlias(commandName);
    logger.info(`Resolved command name: ${resolvedCommandName}`);
    const command = client.commands.get(resolvedCommandName);

    // Keep rank/leaderboard commands inside the dedicated #cmd channel.
    if (['rank', 'leaderboard'].includes(resolvedCommandName.toLowerCase())) {
      if (!(await enforceRankCommandChannel(message))) return;
    }

    if (!command) {
      logger.warn(`Command not found: ${resolvedCommandName}`);
      return; 
    }

    if (isMaintenanceMode() && !isBotOwner(message.author.id)) {
      await message.channel.send({
        embeds: [createEmbed({
          title: 'Maintenance Mode',
          description: getBotMessage('maintenanceMode'),
          color: 'warning',
        })],
      }).catch(() => {});
      return;
    }

    if (!isCommandCategoryEnabled(command.category)) {
      await message.channel.send({
        embeds: [createEmbed({
          title: 'Feature Disabled',
          description: getBotMessage('commandDisabled'),
          color: 'error',
        })],
      }).catch(() => {});
      return;
    }

    const restriction = getPrefixRestriction(command, args, resolveSubcommandAlias);
    if (!supportsPrefixExecution(command) || restriction.blocked) {
      if (restriction.blocked && restriction.reason) {
        const embed = createEmbed({
          title: 'Slash Command Only',
          description: `${restriction.reason}\nUse \`/${resolvedCommandName}\` instead.`,
          color: 'info',
        });
        await message.channel.send({ embeds: [embed] }).catch(() => {});
      }
      return;
    }

    if (!(await isCommandEnabled(client, message.guild.id, resolvePrefixAccessKey(command.data, args), command.category))) {
      const embed = createEmbed({
        title: 'Command Disabled',
        description: 'This command has been disabled for this server.',
        color: 'error',
      });
      await message.channel.send({ embeds: [embed] }).catch(() => {});
      return;
    }

    const mockInteractionForProtection = {
      guildId: message.guild.id,
      user: message.author,
    };
    const abuseProtection = await enforceAbuseProtection(
      mockInteractionForProtection,
      command,
      resolvedCommandName,
    );
    if (!abuseProtection.allowed) {
      const formattedCooldown = formatCooldownDuration(abuseProtection.remainingMs);
      const embed = createEmbed({
        title: 'Command Cooldown',
        description: `This command is on cooldown. Please wait ${formattedCooldown} before trying again.`,
        color: 'error',
      });
      await message.channel.send({ embeds: [embed] }).catch(() => {});
      return;
    }

    logger.info(`Executing prefix command: ${prefix}${commandName} (resolved to ${resolvedCommandName}) by ${message.author.tag}`);
    
    await executePrefixCommand(command, message, args, client, prefix, guildConfig);
  } catch (error) {
    logger.error('Error handling prefix command:', error);
  }
}



async function handleSaytaraGamesCommand(message, client) {
  const filmGuessProcessed = await handleArabicFilmGuess(message);
  if (filmGuessProcessed) return true;
  const pendingSubmission = await submitEdit(message, '');
  if (pendingSubmission) return true;
  const config = await getGuildConfig(client, message.guild.id);
  const prefix = config?.prefix || getCommandPrefix();
  const content = message.content.trim();
  if (content.startsWith(prefix + 'تسليم ')) { const accepted=await submitEdit(message, content.slice((prefix + 'تسليم ').length).trim()); if(!accepted) await message.reply('لا يوجد تحدي إيديت مفتوح للتسليم حالياً.'); return true; }
  if ([prefix+'editbattle',prefix+'تحدي_ايديت',prefix+'تحدي'].includes(content)) {
    const result = await startEditBattle(message.channel, message.author);
    if (!result.ok) await message.reply('❌ '+result.error);
    return true;
  }
  if ([prefix+'mindgames',prefix+'سؤال',prefix+'لعبة_ذكاء'].includes(content)) {
    const result = await startMindGames(message.channel);
    if (!result.ok) await message.reply('❌ '+result.error);
    return true;
  }
  if ([prefix+'خمن_الفيلم',prefix+'خمن_فيلم',prefix+'افلام',prefix+'أفلام'].includes(content)) {
    const result = await startArabicFilmGame(message.channel, client);
    if (!result.ok) await message.reply('❌ '+result.error);
    return true;
  }
  if ([prefix+'خمن_صورة',prefix+'خمن_بالصورة',prefix+'خمن_مسلسل'].includes(content)) {
    const result = await startArabicImageGame(message.channel, client);
    if (!result.ok) await message.reply('❌ '+result.error);
    return true;
  }
  if (content === prefix+'تصويت') {
    const result = await startEditVoting(message.guild.id,message.author.id);
    if (!result.ok) await message.reply('❌ '+result.error);
    return true;
  }
  if (content === prefix+'نقاط_الألعاب' || content === prefix+'نقاط') {
    await message.channel.send({content:'🏆 **ترتيب نقاط SAYTARA**\n'+getSaytaraLeaderboardText(message.guild.id)});
    return true;
  }
  return false;
}

async function handleMafiaCommand(message, client) {
  const guildConfig = await getGuildConfig(client, message.guild.id);
  const prefix = guildConfig?.prefix || getCommandPrefix();
  const content = message.content.trim();
  if (content !== `${prefix}مافيا` && content !== `${prefix}لعبة`) return false;
  await startMafiaLobby(message);
  return true;
}

async function handleCountingGame(message, client) {
  try {
    const config = await getCountingGameConfig(client, message.guild.id);
    if (!config.enabled || !config.channelId || message.channel.id !== config.channelId) {
      return false;
    }

    const content = message.content.trim();
    const validCount = isValidCountingMessage(content, config);
    const invalidAttempt = !validCount || message.author.id === config.lastUserId;

    if (invalidAttempt) {
      await message.delete().catch(() => {});
      await saveCountingGameConfig(client, message.guild.id, {
        ...config,
        nextNumber: 1,
        lastUserId: null,
        currentStreak: 0,
      });

      const failureMessage = await message.channel.send(`❌ Count broken by <@${message.author.id}>. The sequence has been reset to **1**.`);
      setTimeout(() => {
        failureMessage.delete().catch(() => {});
      }, 10000);

      return true;
    }

    await recordCorrectCount(client, message.guild.id, message.author.id);
    return true;
  } catch (error) {
    logger.error('Error handling counting game:', error);
    return false;
  }
}

async function handleLeveling(message, client) {
  try {
    const rateLimitKey = `xp-event:${message.guild.id}:${message.author.id}`;
    const canProcess = await checkRateLimit(rateLimitKey, MESSAGE_XP_RATE_LIMIT_ATTEMPTS, MESSAGE_XP_RATE_LIMIT_WINDOW_MS);
    if (!canProcess) {
      return;
    }

    const levelingConfig = await getLevelingConfig(client, message.guild.id);
    
    if (!levelingConfig?.enabled) {
      return;
    }

    if (levelingConfig.ignoredChannels?.includes(message.channel.id)) {
      return;
    }

    if (levelingConfig.ignoredRoles?.length > 0) {
      const member = await message.guild.members.fetch(message.author.id).catch(() => {
        return null;
      });
      if (member && member.roles.cache.some(role => levelingConfig.ignoredRoles.includes(role.id))) {
        return;
      }
    }

    if (levelingConfig.blacklistedUsers?.includes(message.author.id)) {
      return;
    }

    if (!message.content || message.content.trim().length === 0) {
      return;
    }

    const userData = await getUserLevelData(client, message.guild.id, message.author.id);

    const cooldownTime = levelingConfig.xpCooldown || 60;
    const now = Date.now();
    const timeSinceLastMessage = now - (userData.lastMessage || 0);

    if (timeSinceLastMessage < cooldownTime * 1000) {
      return;
    }

    const minXP = levelingConfig.xpRange?.min || levelingConfig.xpPerMessage?.min || 15;
    const maxXP = levelingConfig.xpRange?.max || levelingConfig.xpPerMessage?.max || 25;

    const safeMinXP = Math.max(1, minXP);
    const safeMaxXP = Math.max(safeMinXP, maxXP);

    const xpToGive = Math.floor(Math.random() * (safeMaxXP - safeMinXP + 1)) + safeMinXP;

    let finalXP = xpToGive;
    if (levelingConfig.xpMultiplier && levelingConfig.xpMultiplier > 1) {
      finalXP = Math.floor(finalXP * levelingConfig.xpMultiplier);
    }

    const result = await addXp(client, message.guild, message.member, finalXP);

    if (result?.leveledUp) {
      logger.info(
        `${message.author.tag} leveled up to level ${result.level} in ${message.guild.name}`
      );
    }
  } catch (error) {
    logger.error('Error handling leveling for message:', error);
  }
}
