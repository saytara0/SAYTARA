import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';

const games = new Map();
const MAX_PLAYERS = 20;

function row(buttons) {
  const rows = [];
  for (let i = 0; i < buttons.length; i += 5) rows.push(new ActionRowBuilder().addComponents(buttons.slice(i, i + 5)));
  return rows;
}

function alive(game) {
  return game.players.filter(player => player.alive);
}

function componentsForTargets(game, action) {
  return row(alive(game).map(player => new ButtonBuilder()
    .setCustomId(`mafia_${action}:${game.id}:${player.id}`)
    .setLabel(player.name.slice(0, 80))
    .setStyle(ButtonStyle.Secondary)));
}

function statusEmbed(game) {
  const lobbyText = `اضغط انضمام للدخول أو خروج لو حبيت تنسحب.\n⏳ بداية اللعبة: <t:${Math.floor(game.startAt / 1000)}:R> (مطلوب 5 لاعبين على الأقل).`;
  const phaseText = game.phase === 'night' ? '🌙 الليل' : '☀️ التصويت النهاري';
  const playersText = game.players.map(p => (p.alive ? '🟢 ' : '💀 ') + '<@' + p.id + '>').join('\n') || 'لسه محدش انضم';
  const description = `**اللاعبين (${game.players.length}/${MAX_PLAYERS}):**\n${playersText}\n\n${game.phase === 'lobby' ? lobbyText : '**المرحلة:** ' + phaseText}`;
  return new EmbedBuilder()
    .setColor(0x5865F2)
    .setTitle('🕵️ لعبة المافيا — Saytara')
    .setDescription(description)
    .setFooter({ text: 'الأدوار بتتبعت في الخاص بسرية' });
}

function lobbyComponents(game) {
  return [new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`mafia_join:${game.id}`).setLabel('انضم للعبة').setEmoji('🎮').setStyle(ButtonStyle.Success),
    new ButtonBuilder().setCustomId(`mafia_leave:${game.id}`).setLabel('خروج').setEmoji('🚪').setStyle(ButtonStyle.Secondary),
    new ButtonBuilder().setCustomId(`mafia_cancel:${game.id}`).setLabel('إلغاء').setStyle(ButtonStyle.Danger)
  )];
}

function finished(game) {
  const mafia = alive(game).filter(p => p.role === 'mafia').length;
  const town = alive(game).length - mafia;
  return mafia === 0 || mafia >= town;
}

async function finish(game, channel, winner) {
  game.phase = 'ended';
  games.delete(game.id);
  await channel.send({ embeds: [new EmbedBuilder().setColor(winner === 'town' ? 0x57F287 : 0xED4245)
    .setTitle(winner === 'town' ? '🏆 المواطنون فازوا!' : '🔪 المافيا فازت!')
    .setDescription(game.players.map(p => `<@${p.id}> — **${p.roleLabel}** ${p.alive ? '🟢' : '💀'}`).join('\n'))] });
}

async function beginNight(game, channel) {
  game.phase = 'night';
  game.nightActions = {};
  await channel.send({ embeds: [new EmbedBuilder().setColor(0x2B2D31).setTitle('🌙 حلّ الليل')
    .setDescription('الأدوار الخاصة تختار في الخاص. ممنوع تكشف دورك أو اختيارك.') ] });
  for (const player of alive(game)) {
    if (!['mafia', 'doctor', 'detective'].includes(player.role)) continue;
    const buttons = componentsForTargets(game, 'night');
    try {
      await (await game.guild.members.fetch(player.id)).send({
        content: player.role === 'mafia' ? '🔪 أنت من المافيا. اختار الشخص اللي عايز تقتله.' :
          player.role === 'doctor' ? '🩺 أنت الطبيب. اختار شخص تحميه الليلة.' :
          '🔎 أنت المحقق. اختار شخص تكشف إذا كان من المافيا.',
        components: buttons
      });
    } catch {
      await channel.send(`⚠️ مش قادر أبعت رسالة خاصة لـ <@${player.id}>. افتح الـ DM عشان تقدر تلعب.`);
    }
  }
}

async function beginDay(game, channel) {
  game.phase = 'day';
  game.votes = {};
  const buttons = row(alive(game).map(player => new ButtonBuilder()
    .setCustomId(`mafia_vote:${game.id}:${player.id}`)
    .setLabel(player.name.slice(0, 80))
    .setStyle(ButtonStyle.Secondary)));
  game.dayMessage = await channel.send({
    embeds: [new EmbedBuilder().setColor(0xFEE75C).setTitle('☀️ النهار — وقت التصويت')
      .setDescription('ناقشوا مين تشكوا فيه، وكل لاعب يصوّت مرة واحدة من الأزرار. التصويت سري.')],
    components: buttons
  });
}


async function startGame(game) {
  if (games.get(game.id) !== game || game.phase !== 'lobby') return;
  const channel = game.guild.channels.cache.get(game.channelId);
  if (!channel) {
    games.delete(game.id);
    return;
  }
  if (game.players.length < 5) {
    game.phase = 'ended';
    games.delete(game.id);
    await game.message.edit({ embeds: [new EmbedBuilder().setColor(0xED4245).setTitle('❌ اللعبة ملغية')
      .setDescription(`انتهى وقت الانتظار، لكن انضم ${game.players.length} لاعبين فقط. لازم 5 لاعبين على الأقل.`)], components: [] }).catch(() => {});
    return;
  }

  const shuffled = [...game.players].sort(() => Math.random() - 0.5);
  const roles = ['mafia', 'doctor', 'detective', ...Array(game.players.length - 3).fill('citizen')];
  shuffled.forEach((p, i) => {
    p.role = roles[i];
    p.roleLabel = ({ mafia: 'مافيا 🔪', doctor: 'طبيب 🩺', detective: 'محقق 🔎', citizen: 'مواطن 👤' })[p.role];
  });
  game.phase = 'night';
  await game.message.edit({ embeds: [statusEmbed(game)], components: [] }).catch(() => {});
  for (const p of game.players) {
    try {
      await (await game.guild.members.fetch(p.id)).send(`🎭 دورك في لعبة Saytara Mafia: **${p.roleLabel}**\n${p.role === 'mafia' ? 'تخلص من المواطنين من غير ما ينكشف أمرك.' : p.role === 'doctor' ? 'احمي لاعب كل ليلة.' : p.role === 'detective' ? 'اكشف المافيا وساعد المواطنين.' : 'اكتشف المافيا وصوّتوا لطردها.'}`);
    } catch {
      await channel.send(`⚠️ <@${p.id}> افتح الرسائل الخاصة؛ البوت مش قادر يبعتلك دورك.`);
    }
  }
  await beginNight(game, channel);
}

export function getMafiaGameStatus(guildId) {
  const game = [...games.values()].find(item => item.guildId === guildId && item.phase !== 'ended');
  if (!game) return { active: false };
  return {
    active: true,
    id: game.id,
    channelId: game.channelId,
    hostId: game.hostId,
    phase: game.phase,
    startAt: game.startAt,
    players: game.players.map(player => ({ id: player.id, name: player.name, alive: player.alive })),
    playerCount: game.players.length,
    aliveCount: alive(game).length,
    maxPlayers: MAX_PLAYERS,
  };
}

export async function cancelMafiaGame(guildId, reason = 'تم إلغاء اللعبة من لوحة التحكم') {
  const game = [...games.values()].find(item => item.guildId === guildId && item.phase !== 'ended');
  if (!game) return false;
  clearTimeout(game.startTimer);
  games.delete(game.id);
  game.phase = 'ended';
  await game.message?.edit({
    embeds: [new EmbedBuilder().setColor(0xED4245).setTitle('❌ تم إلغاء لعبة المافيا').setDescription(reason)],
    components: [],
  }).catch(() => {});
  const channel = game.guild.channels.cache.get(game.channelId);
  await channel?.send('🛑 ' + reason).catch(() => {});
  return true;
}

export async function startMafiaLobby(message) {
  const existing = [...games.values()].find(g => g.guildId === message.guild.id && g.phase !== 'ended');
  if (existing) {
    await message.reply('❌ فيه لعبة مافيا شغالة بالفعل في السيرفر.');
    return true;
  }
  const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const game = { id, guild: message.guild, guildId: message.guild.id, channelId: message.channel.id,
    hostId: message.author.id, startAt: Date.now() + 30_000,
    players: [{ id: message.author.id, name: message.member?.displayName || message.author.username, alive: true }],
    phase: 'lobby' };
  games.set(id, game);
  game.message = await message.channel.send({ embeds: [statusEmbed(game)], components: lobbyComponents(game) });
  game.startTimer = setTimeout(() => startGame(game).catch(error => {
    console.error('Mafia auto-start failed:', error);
    games.delete(game.id);
    message.channel.send('❌ حصل خطأ وإحنا بنبدأ لعبة المافيا. جربوا تعملوا لعبة جديدة.').catch(() => {});
  }), 30_000);
  return true;
}

export async function handleMafiaButton(interaction, client, args) {
  const [id, targetId] = args;
  const game = games.get(id);
  if (!game) return interaction.reply({ content: 'اللعبة دي انتهت أو مش موجودة.', ephemeral: true });
  const action = interaction.customId.split(':')[0].replace('mafia_', '');
  const player = game.players.find(p => p.id === interaction.user.id);

  if (action === 'join') {
    if (game.phase !== 'lobby') return interaction.reply({ content: 'اللعبة بدأت بالفعل.', ephemeral: true });
    if (player) return interaction.reply({ content: 'أنت منضم بالفعل.', ephemeral: true });
    if (game.players.length >= MAX_PLAYERS) return interaction.reply({ content: 'اللعبة وصلت للحد الأقصى (20 لاعب).', ephemeral: true });
    const member = await game.guild.members.fetch(interaction.user.id);
    game.players.push({ id: member.id, name: member.displayName, alive: true });
    return interaction.update({ embeds: [statusEmbed(game)], components: lobbyComponents(game) });
  }

  if (action === 'leave') {
    if (game.phase !== 'lobby') return interaction.reply({ content: 'مينفعش تخرج من التسجيل بعد ما اللعبة تبدأ.', ephemeral: true });
    if (!player) return interaction.reply({ content: 'أنت مش منضم للعبة أصلًا.', ephemeral: true });
    game.players = game.players.filter(p => p.id !== interaction.user.id);
    if (game.hostId === interaction.user.id && game.players.length) game.hostId = game.players[0].id;
    if (game.players.length === 0) {
      clearTimeout(game.startTimer);
      games.delete(id);
      return interaction.update({ content: '🚪 كل اللاعبين خرجوا، تم إلغاء اللعبة.', embeds: [], components: [] });
    }
    return interaction.update({ embeds: [statusEmbed(game)], components: lobbyComponents(game) });
  }

  if (action === 'cancel') {
    if (interaction.user.id !== game.hostId) return interaction.reply({ content: 'صاحب اللعبة فقط يقدر يلغيها.', ephemeral: true });
    clearTimeout(game.startTimer);
    games.delete(id);
    return interaction.update({ content: 'تم إلغاء لعبة المافيا.', embeds: [], components: [] });
  }

  if (!player || !player.alive) return interaction.reply({ content: 'المشاركة متاحة للاعبين الأحياء فقط.', ephemeral: true });

  if (action === 'night') {
    if (game.phase !== 'night' || !['mafia', 'doctor', 'detective'].includes(player.role)) return interaction.reply({ content: 'مش دورك تختار دلوقتي.', ephemeral: true });
    const target = game.players.find(p => p.id === targetId && p.alive && p.id !== player.id);
    if (!target) return interaction.reply({ content: 'اختار لاعب حي تاني.', ephemeral: true });
    if (player.role === 'mafia' && target.role === 'mafia') return interaction.reply({ content: 'مينفعش تختار زميلك في المافيا.', ephemeral: true });
    game.nightActions[player.role] = target.id;
    if (player.role === 'detective') {
      await interaction.update({ content: `🔎 نتيجة التحقيق في **${target.name}**: ${target.role === 'mafia' ? '🚨 من المافيا!' : '✅ مش من المافيا.'}`, components: [] });
    } else {
      await interaction.update({ content: `تم تسجيل اختيارك: **${target.name}**.`, components: [] });
    }
    const required = alive(game).filter(p => ['mafia', 'doctor', 'detective'].includes(p.role)).length;
    if (Object.keys(game.nightActions).length >= required) {
      const victimId = game.nightActions.mafia;
      const savedId = game.nightActions.doctor;
      const victim = game.players.find(p => p.id === victimId);
      if (victim && victimId !== savedId) victim.alive = false;
      const channel = game.guild.channels.cache.get(game.channelId);
      await channel.send(victim && victimId !== savedId ? `💀 تم العثور على <@${victimId}> مقتولًا. كان **${victim.roleLabel}**.` :
        '🩺 مرّت الليلة بسلام، الطبيب أنقذ الضحية!');
      if (finished(game)) return finish(game, channel, alive(game).some(p => p.role === 'mafia') ? 'mafia' : 'town');
      await beginDay(game, channel);
    }
    return;
  }

  if (action === 'vote') {
    if (game.phase !== 'day') return interaction.reply({ content: 'التصويت مش مفتوح دلوقتي.', ephemeral: true });
    if (game.votes[player.id]) return interaction.reply({ content: 'أنت صوّت بالفعل.', ephemeral: true });
    const target = game.players.find(p => p.id === targetId && p.alive);
    if (!target || target.id === player.id) return interaction.reply({ content: 'اختار لاعب حي تاني.', ephemeral: true });
    game.votes[player.id] = target.id;
    await interaction.reply({ content: `صوّت لـ **${target.name}**.`, ephemeral: true });
    if (Object.keys(game.votes).length >= alive(game).length) {
      const counts = Object.values(game.votes).reduce((acc, id) => (acc[id] = (acc[id] || 0) + 1, acc), {});
      const max = Math.max(...Object.values(counts));
      const winners = Object.keys(counts).filter(id => counts[id] === max);
      const channel = game.guild.channels.cache.get(game.channelId);
      if (winners.length === 1) {
        const eliminated = game.players.find(p => p.id === winners[0]);
        eliminated.alive = false;
        await channel.send(`⚖️ تم طرد <@${eliminated.id}> بالتصويت. كان دوره: **${eliminated.roleLabel}**.`);
      } else {
        await channel.send('⚖️ التصويت انتهى بالتعادل. محدش خرج.');
      }
      await game.dayMessage.edit({ components: [] }).catch(() => {});
      if (finished(game)) return finish(game, channel, alive(game).some(p => p.role === 'mafia') ? 'mafia' : 'town');
      await beginNight(game, channel);
    }
  }
}

export default { startMafiaLobby, handleMafiaButton };
