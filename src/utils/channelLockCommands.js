import { PermissionFlagsBits } from 'discord.js';
import { logModerationAction } from './moderation.js';
import { createEmbed } from './embeds.js';
import { logger } from './logger.js';

export async function handleChannelLockCommands(message) {
  const command = message.content.trim().toLowerCase();
  if (command !== ',lock' && command !== ',unlock') return false;

  const locking = command === ',lock';
  if (!message.member?.permissions.has(PermissionFlagsBits.ManageChannels)) {
    await message.reply({ embeds: [createEmbed({
      title: '❌ مفيش صلاحية',
      description: 'محتاج صلاحية Manage Channels عشان تستخدم الأمر ده.',
      color: 'error',
    })] }).catch(() => {});
    return true;
  }

  const channel = message.channel;
  if (!channel.permissionOverwrites?.edit || !channel.guild) {
    await message.reply('الأمر ده مش مدعوم في الشات ده.').catch(() => {});
    return true;
  }

  try {
    const everyoneRole = message.guild.roles.everyone;
    const botMember = message.guild.members.me;
    if (!botMember?.permissionsIn(channel).has(PermissionFlagsBits.ManageChannels)) {
      await message.reply('البوت محتاج صلاحية Manage Channels في الروم دي.').catch(() => {});
      return true;
    }

    const current = channel.permissionOverwrites.cache.get(everyoneRole.id);
    if (locking && current?.deny.has(PermissionFlagsBits.SendMessages)) {
      await message.reply('🔒 الشات مقفول بالفعل على الكل.').catch(() => {});
      return true;
    }
    if (!locking && current?.allow.has(PermissionFlagsBits.SendMessages)) {
      await message.reply('🔓 الشات مفتوح بالفعل للكل.').catch(() => {});
      return true;
    }

    await channel.permissionOverwrites.edit(
      everyoneRole,
      { SendMessages: locking ? false : null },
      { reason: `${locking ? 'Channel locked' : 'Channel unlocked'} by ${message.author.tag} (${message.author.id})` }
    );

    const action = locking ? 'Channel Locked' : 'Channel Unlocked';
    await logModerationAction({
      client: message.client,
      guild: message.guild,
      event: {
        action,
        target: `#${channel.name} (${channel.id})`,
        executor: `${message.author.tag} (${message.author.id})`,
        reason: locking ? 'Send Messages denied for @everyone' : 'Send Messages override reset for @everyone',
        metadata: {
          moderatorId: message.author.id,
          channelId: channel.id,
          channelName: channel.name,
        },
      },
    });

    await message.channel.send({ embeds: [createEmbed({
      title: locking ? '🔒 تم قفل الشات' : '🔓 تم فتح الشات',
      description: locking
        ? 'تم منع **الجميع** من إرسال الرسائل في الروم دي.'
        : 'تم السماح للجميع بالكلام مرة تانية حسب صلاحيات الروم والفئة.',
      color: locking ? 'warning' : 'success',
    })] });
    return true;
  } catch (error) {
    logger.error('Channel lock command failed:', error);
    await message.reply('❌ مقدرتش أغير صلاحيات الشات. اتأكد إن البوت عنده Manage Channels وإن رتبته وصلاحياته تسمح بكده.').catch(() => {});
    return true;
  }
}
