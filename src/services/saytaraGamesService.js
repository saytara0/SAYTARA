import { ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder } from 'discord.js';

const games = new Map();
const scores = new Map();
const themes = ['Batman Cinematic Edit','Spider-Man Velocity','Anime Edit','Harley Quinn Transition','Football Hype Edit','Color Grading Challenge','Smooth Twixtor','Beat Sync Challenge'];
const questions = [
  { q:'أي برنامج مشهور للمونتاج والمؤثرات البصرية؟', a:['After Effects','Excel','Notepad','Calculator'], correct:0 },
  { q:'اختصار أداة تحريك الـ Position في After Effects؟', a:['P','S','R','T'], correct:0 },
  { q:'ما معنى FPS؟', a:['Frames Per Second','File Processing System','Fast Pixel Size','Frame Preview Setting'], correct:0 },
  { q:'أي صيغة شائعة للفيديو بخلفية شفافة؟', a:['MOV مع Alpha','MP3','TXT','JPG'], correct:0 },
  { q:'ما وظيفة الـ Keyframe؟', a:['تحديد قيمة في زمن معين','حذف المشروع','رفع الصوت فقط','تغيير اسم الملف'], correct:0 },
  { q:'أي عنصر يتحكم في سرعة الحركة بين Keyframes؟', a:['Graph Editor','Brush Tool','Crop Tool','Pen Drive'], correct:0 },
  { q:'ما المقصود بـ Color Grading؟', a:['معالجة ألوان اللقطة','قص الصوت','ضغط الملف','تغيير FPS فقط'], correct:0 },
  { q:'أي امتداد شائع لمشروع After Effects؟', a:['.aep','.psd','.mp3','.docx'], correct:0 },
];
const key = (guildId) => String(guildId);
const customGamesKey = (guildId) => 'saytara:custom-games:' + String(guildId);
export async function getCustomGameContent(client,guildId){
 const raw=await client?.db?.get?.(customGamesKey(guildId),{});
 return {emojiQuestions:Array.isArray(raw?.emojiQuestions)?raw.emojiQuestions:[],imageQuestions:Array.isArray(raw?.imageQuestions)?raw.imageQuestions:[]};
}
export async function saveCustomGameContent(client,guildId,content){
 const emojiQuestions=Array.isArray(content?.emojiQuestions)?content.emojiQuestions.slice(0,300):[];
 const imageQuestions=Array.isArray(content?.imageQuestions)?content.imageQuestions.slice(0,150):[];
 const cleanEmoji=emojiQuestions.map((q,i)=>({id:String(q.id||('emoji-'+Date.now()+'-'+i)).slice(0,80),film:String(q.film||'').trim().slice(0,100),emojis:String(q.emojis||'').trim().slice(0,200)})).filter(q=>q.film&&q.emojis);
 const cleanImages=imageQuestions.map((q,i)=>({id:String(q.id||('image-'+Date.now()+'-'+i)).slice(0,80),title:String(q.title||'').trim().slice(0,100),imageUrl:String(q.imageUrl||'').trim().slice(0,2000),assetMessageId:String(q.assetMessageId||'').slice(0,30)})).filter(q=>q.title&&/^https:\\/\\//i.test(q.imageUrl));
 const saved={emojiQuestions:cleanEmoji,imageQuestions:cleanImages};
 await client.db.set(customGamesKey(guildId),saved);
 return saved;
}

function addScore(guildId,userId,amount){const k=key(guildId);if(!scores.has(k))scores.set(k,new Map());const board=scores.get(k);board.set(userId,(board.get(userId)||0)+amount);}
function scoreBoard(guildId){return [...(scores.get(key(guildId))||new Map()).entries()].sort((a,b)=>b[1]-a[1]).slice(0,10);}
function row(buttons){const rows=[];for(let i=0;i<buttons.length;i+=5)rows.push(new ActionRowBuilder().addComponents(buttons.slice(i,i+5)));return rows;}
function active(guildId){return games.get(key(guildId));}
function clear(game){if(game?.timer)clearTimeout(game.timer);if(game?.countdownInterval)clearInterval(game.countdownInterval);}
export function getSaytaraGamesStatus(guildId){
 const g=active(guildId);
 return {editBattle:g?.type==='editbattle'?{active:true,phase:g.phase,channelId:g.channelId,theme:g.theme,players:g.players?.size||0,submissions:g.submissions?.size||0,votes:g.votes?.size||0}: {active:false},
 mindGames:g?.type==='mindgames'?{active:true,channelId:g.channelId,question:g.question?.q}: {active:false},
 leaderboard:scoreBoard(guildId).map(([userId,points])=>({userId,points}))};
}
function editBattleLobbyEmbed(game,seconds){
 const names=[...game.players.values()].map(p=>'• <@'+p.id+'>').join('\n')||'لسه محدش دخل التحدي — دوس دخول وشارك!';
 return new EmbedBuilder().setColor(0x8b5cf6).setTitle('🎬 SAYTARA EDIT BATTLE').setDescription('**التحدي:** '+game.theme+'\n\n**اللاعبين ('+game.players.size+'):**\n'+names+'\n\n⏳ **اللعبة هتبدأ بعد:**').addFields({name:'العد التنازلي',value:'**'+seconds+' ثانية**',inline:true}).setFooter({text:'SAYTARA · اختار دخول لو حابب تشارك، أو خروج لو غيرت رأيك.'});
}
function editBattleLobbyButtons(game){
 return [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('saytara_game:join:'+game.guildId).setLabel('دخول').setEmoji('🎮').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('saytara_game:leave:'+game.guildId).setLabel('خروج').setEmoji('🚪').setStyle(ButtonStyle.Secondary)
 )];
}
function editBattleSubmissionButtons(game){
 return [new ActionRowBuilder().addComponents(
  new ButtonBuilder().setCustomId('saytara_game:submit:'+game.guildId).setLabel('تسليم الإيديت').setEmoji('📩').setStyle(ButtonStyle.Success),
  new ButtonBuilder().setCustomId('saytara_game:withdraw:'+game.guildId).setLabel('انسحاب').setEmoji('🚪').setStyle(ButtonStyle.Danger)
 )];
}
export async function startEditBattle(channel,host){
 const existing=active(channel.guildId);if(existing)return {ok:false,error:'فيه لعبة تانية شغالة بالفعل في السيرفر.'};
 const theme=themes[Math.floor(Math.random()*themes.length)];
 const game={type:'editbattle',guildId:channel.guildId,channelId:channel.id,channel,hostId:host?.id||null,theme,phase:'lobby',players:new Map(),submissions:new Map(),votes:new Map(),lobbyEndsAt:Date.now()+30_000};
 games.set(key(channel.guildId),game);
 game.awaitingSubmissions=new Set();
 game.message=await channel.send({embeds:[editBattleLobbyEmbed(game,30)],components:editBattleLobbyButtons(game)});
 game.countdownInterval=setInterval(async()=>{
  if(games.get(key(game.guildId))!==game||game.phase!=='lobby')return;
  const seconds=Math.max(0,Math.ceil((game.lobbyEndsAt-Date.now())/1000));
  await game.message.edit({embeds:[editBattleLobbyEmbed(game,seconds)],components:editBattleLobbyButtons(game)}).catch(()=>{});
 },1000);
 game.timer=setTimeout(async()=>{
  if(games.get(key(game.guildId))!==game||game.phase!=='lobby')return;
  clear(game);game.phase='submissions';
  await game.message.edit({embeds:[new EmbedBuilder().setColor(0x22c55e).setTitle('🚀 بدأ SAYTARA EDIT BATTLE!').setDescription('**التحدي:** '+game.theme+'\n\n**المشاركين:** '+(game.players.size?[...game.players.values()].map(p=>'<@'+p.id+'>').join('، '):'لم ينضم أحد في وقت الانتظار')+'\n\n📩 باب التسليم مفتوح لمدة **10 دقائق**. اضغط زر **تسليم الإيديت** ثم ابعت الفيديو مباشرةً هنا، أو ابعت رابط الإيديت.\nتقدر تنسحب في أي وقت قبل انتهاء التسليم. بعد انتهاء الوقت يبدأ التصويت تلقائياً، أو يقدر صاحب التحدي يكتب `!تصويت`.\n\n🏆 الفائز: **100 نقطة** · كل مشاركة: **10 نقاط**.')],components:editBattleSubmissionButtons(game)}).catch(()=>{});
  game.timer=setTimeout(()=>finishSubmissions(game).catch(()=>{}),10*60*1000);
 },30_000);
 return {ok:true,theme};
}
export async function startEditVoting(guildId, actorId){const game=active(guildId);if(!game||game.type!=='editbattle'||game.phase!=='submissions')return {ok:false,error:'لا يوجد تحدي إيديت مفتوح للتصويت.'};if(game.hostId!==actorId)return {ok:false,error:'صاحب التحدي أو الإدارة فقط يقدروا يفتحوا التصويت.'};clear(game);await finishSubmissions(game);return {ok:true};}

async function finishSubmissions(game){
 if(games.get(key(game.guildId))!==game||game.phase!=='submissions')return;
 if(!game.submissions.size){games.delete(key(game.guildId));return game.channel?.send('⌛ انتهى تحدي الإيديت من غير مشاركات.');}
 game.phase='voting';game.votes=new Map();
 const buttons=[...game.submissions.entries()].map(([userId,s])=>new ButtonBuilder().setCustomId('saytara_game:vote:'+game.guildId+':'+userId).setLabel((s.name||'Editor').slice(0,80)).setStyle(ButtonStyle.Primary));
 const channel=game.channel;
 game.voteMessage=await channel.send({embeds:[new EmbedBuilder().setColor(0x22d3ee).setTitle('🗳️ تصويت SAYTARA EDIT BATTLE').setDescription([...game.submissions.entries()].map(([id,s],i)=>'**'+(i+1)+'.** <@'+id+'> — '+s.url).join('\n')+'\n\nاختار أفضل إيديت من الأزرار. كل عضو له صوت واحد.')],components:row(buttons)});
 clear(game);game.timer=setTimeout(()=>finishEditBattle(game).catch(()=>{}),90_000);
}
async function finishEditBattle(game){
 if(games.get(key(game.guildId))!==game)return;
 const counts=new Map();for(const target of game.votes.values())counts.set(target,(counts.get(target)||0)+1);
 const ranked=[...counts.entries()].sort((a,b)=>b[1]-a[1]);
 const channel=game.channel;
 if(ranked.length){const winner=ranked[0][0];addScore(game.guildId,winner,100);for(const [id] of game.submissions){addScore(game.guildId,id,10);}await channel.send({embeds:[new EmbedBuilder().setColor(0xfbbf24).setTitle('🏆 نتيجة EDIT BATTLE').setDescription('الفائز: <@'+winner+'> بـ **'+ranked[0][1]+'** صوت!\nحصل الفائز على 100 نقطة، وكل مشارك على 10 نقاط.') ]});}
 else await channel.send('انتهى التصويت بدون أصوات.');
 games.delete(key(game.guildId));
}
export async function submitEdit(message,url){
 const g=active(message.guild.id);
 if(!g||g.type!=='editbattle'||g.phase!=='submissions')return false;
 const attachment=[...message.attachments.values()].find(a=>a.contentType?.startsWith('video/')||/\.(mp4|mov|webm|m4v)$/i.test(a.name||''));
 const submissionUrl=(url||'').trim()||attachment?.url||( /^https?:\/\//i.test(message.content.trim()) ? message.content.trim() : '');
 if(!/^https?:\/\//i.test(submissionUrl)||submissionUrl.length>5000){
  if(g.awaitingSubmissions?.has(message.author.id)) await message.reply('📩 ابعت فيديو مرفق أو رابط يبدأ بـ http:// أو https://.');
  return Boolean(g.awaitingSubmissions?.has(message.author.id));
 }
 if(g.submissions.has(message.author.id))return message.reply('أنت سلّمت مشاركة بالفعل. اضغط انسحاب لو عايز تلغيها.');
 if(g.submissions.size>=25)return message.reply('وصلنا للحد الأقصى للمشاركات في الجولة دي (25).');
 g.submissions.set(message.author.id,{url:submissionUrl,name:message.member?.displayName||message.author.username});
 g.awaitingSubmissions?.delete(message.author.id);
 await message.reply('✅ تم استلام إيديتك في SAYTARA EDIT BATTLE!');
 return true;
}

const arabicFilmRounds = [
 {emojis:'🐘🔵',answers:['الفيل الأزرق']},
 {emojis:'🍯⚫',answers:['عسل أسود']},
 {emojis:'👨‍🎓🏫🇺🇸',answers:['صعيدي في الجامعة الأمريكية']},
 {emojis:'👨‍🦲😂',answers:['اللمبي']},
 {emojis:'👨‍🏫🏫',answers:['الناظر']},
 {emojis:'👥2️⃣🎭',answers:['كده رضا']},
 {emojis:'🏝️🔫',answers:['الجزيرة']},
 {emojis:'🕊️🚫🔙',answers:['لا تراجع ولا استسلام']},
 {emojis:'👵🏻😱',answers:['تيتة رهيبة']},
 {emojis:'🐦✈️',answers:['طير أنت']},
 {emojis:'👨‍⚖️💰',answers:['عايز حقي']},
 {emojis:'👨‍❤️‍👩📅',answers:['عمر وسلمى']},
 {emojis:'👨‍🔧🚗',answers:['أبو علي']},
 {emojis:'😈💍😂',answers:['جعلتني مجرماً']},
 {emojis:'🌪️🏙️',answers:['هي فوضى']}
];
function normalizeFilmAnswer(value){
 return String(value||'').toLowerCase().normalize('NFKD').replace(/[\u064B-\u065F\u0670]/g,'').replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/[ىي]/g,'ي').replace(/[^\p{L}\p{N}]+/gu,'').trim();
}
export async function startArabicFilmGame(channel,client){
 if(active(channel.guildId))return {ok:false,error:'فيه لعبة تانية شغالة بالفعل في السيرفر.'};
 const round=arabicFilmRounds[Math.floor(Math.random()*arabicFilmRounds.length)];
 const game={type:'arabicfilm',guildId:channel.guildId,channelId:channel.id,channel,round,answer:round.answers[0],phase:'guessing'};
 games.set(key(channel.guildId),game);
 await channel.send({embeds:[new EmbedBuilder().setColor(0xf59e0b).setTitle('🎬 خمن الفيلم العربي').setDescription('**اسم الفيلم من الإيموجي:**\\n\\n# '+round.emojis+'\\n\\n⏳ معاكم **30 ثانية**!\\nاكتب اسم الفيلم في الشات — أول إجابة صحيحة تكسب **20 نقطة** 🏆')]});
 game.timer=setTimeout(async()=>{if(games.get(key(game.guildId))!==game)return;games.delete(key(game.guildId));await channel.send('⏰ الوقت انتهى! الإجابة كانت: **'+game.answer+'** 🎬');},30_000);
 return {ok:true};
}

export async function startArabicImageGame(channel,client){
 if(active(channel.guildId))return {ok:false,error:'فيه لعبة تانية شغالة بالفعل في السيرفر.'};
 const content=await getCustomGameContent(client,channel.guildId);
 if(!content.imageQuestions.length)return {ok:false,error:'مفيش صور مضافة لسه. أضف صور أفلام أو مسلسلات من لوحة التحكم الأول.'};
 const item=content.imageQuestions[Math.floor(Math.random()*content.imageQuestions.length)];
 const game={type:'arabicimage',guildId:channel.guildId,channelId:channel.id,channel,answer:item.title,phase:'guessing'};
 games.set(key(channel.guildId),game);
 await channel.send({embeds:[new EmbedBuilder().setColor(0xa78bfa).setTitle('🖼️ خمن الفيلم أو المسلسل من الصورة').setDescription('**إيه اسم العمل ده؟**\n\n⏳ معاكم **30 ثانية** — أول إجابة صحيحة تكسب **20 نقطة** 🏆').setImage(item.imageUrl)]});
 game.timer=setTimeout(async()=>{if(games.get(key(game.guildId))!==game)return;games.delete(key(game.guildId));await channel.send('⏰ الوقت انتهى! الإجابة كانت: **'+game.answer+'** 🎬');},30_000);
 return {ok:true};
}
export async function handleArabicFilmGuess(message){
 const game=active(message.guild.id);
 if(!game||!['arabicfilm','arabicimage'].includes(game.type)||game.phase!=='guessing'||message.channel.id!==game.channelId)return false;
 const guess=normalizeFilmAnswer(message.content);
 if(!guess)return false;
 const accepted=game.type==='arabicimage'?normalizeFilmAnswer(game.answer)===guess:game.round.answers.some(answer=>normalizeFilmAnswer(answer)===guess);
 if(!accepted)return false;
 clear(game);games.delete(key(game.guildId));addScore(game.guildId,message.author.id,20);
 await message.channel.send('🎉 برافو <@'+message.author.id+'>! الإجابة صح: **'+game.answer+'** — كسبت **20 نقطة** 🏆');
 return true;
}
export async function startMindGames(channel){
 if(active(channel.guildId))return {ok:false,error:'فيه لعبة تانية شغالة بالفعل في السيرفر.'};
 const source=questions[Math.floor(Math.random()*questions.length)];const question={q:source.q,a:[...source.a],correct:source.correct};const shuffled=question.a.map((text,index)=>({text,correct:index===question.correct})).sort(()=>Math.random()-0.5);question.a=shuffled.map(item=>item.text);question.correct=shuffled.findIndex(item=>item.correct);
 const game={type:'mindgames',guildId:channel.guildId,channelId:channel.id,channel,question,answers:new Map()};
 games.set(key(channel.guildId),game);
 const buttons=question.a.map((answer,i)=>new ButtonBuilder().setCustomId('saytara_game:answer:'+channel.guildId+':'+i).setLabel(answer).setStyle(ButtonStyle.Secondary));
 game.message=await channel.send({embeds:[new EmbedBuilder().setColor(0x06b6d4).setTitle('🧠 SAYTARA MIND GAMES').setDescription('**'+question.q+'**\n\nاختار إجابتك من الأزرار — معاك 20 ثانية!\nكل إجابة صحيحة = 20 نقطة.')],components:row(buttons)});
 game.timer=setTimeout(async()=>{if(games.get(key(game.guildId))!==game)return;await game.message.edit({embeds:[new EmbedBuilder().setColor(0x64748b).setTitle('⏱️ انتهى الوقت').setDescription('الإجابة الصحيحة: **'+question.a[question.correct]+'**')] ,components:[]}).catch(()=>{});games.delete(key(game.guildId));},20_000);
 return {ok:true};
}
export async function handleSaytaraGameButton(interaction,args){
 const [action,guildId,value]=args;const g=active(guildId);
 if(!g)return interaction.reply({content:'الجولة انتهت بالفعل.',ephemeral:true});
 if(g.type==='editbattle'&&g.phase==='submissions'&&action==='submit'){
  if(g.submissions.has(interaction.user.id))return interaction.reply({content:'إيديتك متسلم بالفعل. لو عايز تلغيه اضغط انسحاب.',ephemeral:true});
  g.awaitingSubmissions.add(interaction.user.id);
  return interaction.reply({content:'📩 ابعت الفيديو كمرفق في الروم ده، أو ابعت رابط الإيديت في الرسالة الجاية. هسجل أول فيديو أو رابط تبعته.',ephemeral:true});
 }
 if(g.type==='editbattle'&&g.phase==='submissions'&&action==='withdraw'){
  const hadSubmission=g.submissions.delete(interaction.user.id);
  g.awaitingSubmissions?.delete(interaction.user.id);
  g.players.delete(interaction.user.id);
  return interaction.reply({content:hadSubmission?'🚪 تم سحب مشاركتك والانسحاب من التحدي.':'🚪 تم انسحابك من التحدي.',ephemeral:true});
 }
 if(g.type==='editbattle'&&g.phase==='lobby'&&(action==='join'||action==='leave')){
  if(action==='join'){
   if(g.players.has(interaction.user.id))return interaction.reply({content:'أنت داخل التحدي بالفعل 🎮',ephemeral:true});
   g.players.set(interaction.user.id,{id:interaction.user.id,name:interaction.member?.displayName||interaction.user.username});
   await interaction.deferUpdate();
  }else{
   if(!g.players.has(interaction.user.id))return interaction.reply({content:'أنت مش مشترك في التحدي.',ephemeral:true});
   g.players.delete(interaction.user.id);
   await interaction.deferUpdate();
  }
  const seconds=Math.max(0,Math.ceil((g.lobbyEndsAt-Date.now())/1000));
  await g.message.edit({embeds:[editBattleLobbyEmbed(g,seconds)],components:editBattleLobbyButtons(g)}).catch(()=>{});
  return;
 }
 if(action==='vote'&&g.type==='editbattle'&&g.phase==='voting'){
  if(g.votes.has(interaction.user.id))return interaction.reply({content:'صوتك اتسجل بالفعل.',ephemeral:true});
  if(!g.submissions.has(value))return interaction.reply({content:'المشاركة دي مش موجودة.',ephemeral:true});
  g.votes.set(interaction.user.id,value);return interaction.reply({content:'✅ تم تسجيل صوتك!',ephemeral:true});
 }
 if(action==='answer'&&g.type==='mindgames'){
  if(g.answers.has(interaction.user.id))return interaction.reply({content:'جاوبت بالفعل في الجولة دي.',ephemeral:true});
  const answer=Number(value);g.answers.set(interaction.user.id,answer);
  if(answer===g.question.correct){addScore(guildId,interaction.user.id,20);return interaction.reply({content:'🎉 إجابة صحيحة! كسبت 20 نقطة.',ephemeral:true});}
  return interaction.reply({content:'❌ مش الإجابة الصح. حظ أوفر!',ephemeral:true});
 }
 return interaction.reply({content:'الاختيار ده مش متاح دلوقتي.',ephemeral:true});
}
export async function stopSaytaraGame(guildId,reason='تم إيقاف اللعبة بواسطة الإدارة'){
 const g=active(guildId);if(!g)return false;clear(g);games.delete(key(guildId));
 await g.message?.edit({components:[]}).catch(()=>{});await g.channel?.send('🛑 '+reason).catch(()=>{});return true;
}
export function getSaytaraLeaderboardText(guildId){const rows=scoreBoard(guildId);return rows.length?rows.map(([id,points],i)=>(i+1)+'. <@'+id+'> — '+points+' نقطة').join('\n'):'لسه مفيش نقاط. ابدأوا اللعب عشان يظهر الترتيب!';}
