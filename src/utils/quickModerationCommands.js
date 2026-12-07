import { PermissionFlagsBits } from 'discord.js';
import { ModerationService } from '../services/moderation/moderationService.js';
import { createEmbed } from './embeds.js';
import { logger } from './logger.js';

const COMMANDS = new Map([
  ['اتكلم', 'untimeout'],
  ['زغلل', 'ban'],
  ['برا', 'kick'],
]);

function getTargetIdFromReply(message) {
  return message.reference?.messageId || null;
}

export async function handleQuickModerationCommands(message, client) {
  const content = message.content.trim();
  const match = content.match(/^(?:(<@!?\\d+>)\\s*)?(!?(?:اتكلم|زغلل|برا))(?:\\s+([\\s\\S]*))?$/u);
  if (!match) return false;

  const command = COMMANDS.get(match[2].replace(/^!/, '').toLowerCase());
  if (!command) return false;

  const requiredPermission = command === 'untimeout'
    ? PermissionFlagsBits.ModerateMembers
    : command === 'ban'
      ? PermissionFlagsBits.BanMembers
      : PermissionFlagsBits.KickMembers;

  if (!message.member?.permissions.has(requiredPermission)) {
    await message.reply({ embeds: [createEmbed({
      title: '❌ مفيش صلاحية',
      description: 'مش معاك الصلاحية المطلوبة لتنفيذ الأمر ده.',
      color: 'error',
    })] }).catch(() => {});
    return true;
  }

  try {
    const mentionedUser = message.mentions.users.first();
    const repliedMessage = !mentionedUser && getTargetIdFromReply(message)
      ? await message.channel.messages.fetch(getTargetIdFromReply(message)).catch(() => null)
      : null;
    const targetUser = mentionedUser || repliedMessage?.author;

    if (!targetUser) {
      await message.reply('منشن العضو أو اعمل Reply على رسالته واكتب الأمر.').catch(() => {});
      return true;
    }

    if (targetUser.id === message.author.id) {
      await message.reply('مينفعش تنفذ الأمر على نفسك.').catch(() => {});
      return true;
    }

    const reasonText = (match[3] || '')
      .replace(/<@!?\d+>/g, '')
      .trim();
    const reason = reasonText || ({
      untimeout: 'Timeout removed by اتكلم prefix command',
      ban: 'Permanent ban by زغلل prefix command',
      kick: 'Removed by برا prefix command',
    })[command];

    const moderator = message.member;
    const guild = message.guild;
    let result;

    if (command === 'untimeout') {
      const member = await guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await message.reply('العضو مش موجود في السيرفر.').catch(() => {});
        return true;
      }
      result = await ModerationService.removeTimeoutUser({ guild, member, moderator, reason });
    } else if (command === 'ban') {
      result = await ModerationService.banUser({ guild, user: targetUser, moderator, reason, deleteDays: 0 });
    } else {
      const member = await guild.members.fetch(targetUser.id).catch(() => null);
      if (!member) {
        await message.reply('العضو مش موجود في السيرفر عشان أعمله Kick.').catch(() => {});
        return true;
      }
      result = await ModerationService.kickUser({ guild, member, moderator, reason });
    }

    const actionText = command === 'untimeout' ? 'اتشال عنه التايم' : command === 'ban' ? 'اتعمله Ban نهائي' : 'اتعمله Kick وخرج من السيرفر';
    await message.reply({ embeds: [createEmbed({
      title: '✅ تم تنفيذ الأمر',
      description: `**<@${targetUser.id}>** ${actionText}.\n**بواسطة:** <@${message.author.id}>\n**السبب:** ${reason}`,
      color: 'success',
    })] }).catch(() => {});
    return true;
  } catch (error) {
    logger.error(`Quick moderation command failed (${command}):`, error);
    await message.reply({
      embeds: [createEmbed({
        title: '❌ فشل تنفيذ الأمر',
        description: error?.publicMessage || error?.message || 'حصل خطأ أثناء تنفيذ الأمر. راجع صلاحيات البوت وترتيب الرتب.',
        color: 'error',
      })],
    }).catch(() => {});
    return true;
  }
}
