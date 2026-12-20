import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PermissionFlagsBits } from 'discord.js';
import { ModerationService } from '../services/moderation/moderationService.js';
import { getGuildConfig, updateGuildConfig } from '../services/config/guildConfig.js';
import { getLevelingConfig, saveLevelingConfig, getLeaderboard, setUserLevel, addLevels, removeLevels } from '../services/leveling/leveling.js';
import { getCountingGameConfig, activateCountingGame, disableCountingGame, resetCountingGame, getCountingSystemChoices } from '../services/countingGameService.js';
import { getGuildMusicData } from '../services/music/playerStore.js';
import { getMafiaGameStatus, cancelMafiaGame, startMafiaLobby } from '../services/mafiaGameService.js';
import { getSaytaraGamesStatus, startEditBattle, startMindGames, startArabicFilmGame, startArabicImageGame, getCustomGameContent, saveCustomGameContent, stopSaytaraGame } from '../services/saytaraGamesService.js';
import { commandAliases } from '../config/commands/commandAliases.js';
import { getServerCounters, saveServerCounters, updateCounter, COUNTER_TYPE_CONFIG } from '../services/serverstatsService.js';
import { getJoinToCreateConfig, saveJoinToCreateConfig } from '../utils/database.js';

const COOKIE = 'saytara_dashboard';
const STATE_COOKIE = 'saytara_oauth_state';
const SESSION_TTL = 7 * 24 * 60 * 60;
let roleMemberSnapshot = { guildId: null, at: 0, members: [] };

async function getAllGuildMembers(guild) {
  if (roleMemberSnapshot.guildId === guild.id && Date.now() - roleMemberSnapshot.at < 20000) return roleMemberSnapshot.members;
  const all = [];
  let after;
  for (let page = 0; page < 100; page++) {
    const batch = await guild.members.fetch({ limit: 1000, ...(after ? { after } : {}) });
    if (!batch.size) break;
    all.push(...batch.values());
    after = batch.last().id;
    if (batch.size < 1000) break;
  }
  roleMemberSnapshot = { guildId: guild.id, at: Date.now(), members: all };
  return all;
}

function secret() {
  return process.env.DASHBOARD_SESSION_SECRET || '';
}

function signature(value) {
  return createHmac('sha256', secret()).update(value).digest('base64url');
}

function safeEqual(a, b) {
  const left = Buffer.from(String(a || ''));
  const right = Buffer.from(String(b || ''));
  return left.length === right.length && timingSafeEqual(left, right);
}

function signedValue(value) {
  const encoded = Buffer.from(value).toString('base64url');
  return encoded + '.' + signature(encoded);
}

function readSignedValue(value) {
  if (!value || !secret()) return null;
  const [encoded, sig] = value.split('.');
  if (!encoded || !sig || !safeEqual(signature(encoded), sig)) return null;
  try { return Buffer.from(encoded, 'base64url').toString(); } catch { return null; }
}

function cookies(req) {
  return Object.fromEntries(String(req.headers.cookie || '').split(';').map((part) => {
    const index = part.indexOf('=');
    if (index < 0) return ['', ''];
    const raw = part.slice(index + 1).trim();
    let decoded = raw;
    try { decoded = decodeURIComponent(raw); } catch {}
    return [part.slice(0, index).trim(), decoded];
  }).filter(([key]) => key));
}

function setCookie(res, name, value, maxAge, sameSite = 'Lax') {
  res.append('Set-Cookie', name + '=' + encodeURIComponent(value) + '; Path=/; HttpOnly; Secure; SameSite=' + sameSite + '; Max-Age=' + maxAge);
}

function clearCookie(res, name) {
  res.append('Set-Cookie', name + '=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
}

function getSession(req) {
  const raw = readSignedValue(cookies(req)[COOKIE]);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw);
    if (!session.expiresAt || session.expiresAt < Date.now()) return null;
    return session;
  } catch { return null; }
}

function oauthConfig(req) {
  const clientId = process.env.DISCORD_OAUTH_CLIENT_ID || process.env.CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET || process.env.CLIENT_SECRET;
  const protocol = req.get('x-forwarded-proto') || req.protocol;
  const redirectUri = process.env.DASHBOARD_REDIRECT_URI || (protocol + '://' + req.get('host') + '/dashboard/oauth/callback');
  return { clientId, clientSecret, redirectUri };
}

function dashboardPage() {
  return String.raw`<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="theme-color" content="#0c0a13"><title>SAYTARA CONTROL</title>
<style>
@import url('https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800;900&display=swap');
:root{color-scheme:dark;--bg:#0b0911;--panel:#14111e;--panel2:#1b1728;--line:#2a2438;--text:#f4f0fb;--muted:#a69db7;--purple:#9b6cff;--cyan:#54d7e9;--red:#ff657d;--green:#55d6a2}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(ellipse at 85% 0%,#2c1750 0,transparent 34%),var(--bg);color:var(--text);font-family:Cairo,system-ui,sans-serif;min-height:100vh}
button,input,select,textarea{font:inherit}button{cursor:pointer;border:0}.shell{display:grid;grid-template-columns:250px 1fr;min-height:100vh}.side{padding:26px 18px;border-left:1px solid var(--line);background:#0e0b16eF;position:sticky;top:0;height:100vh}.brand{display:flex;gap:12px;align-items:center;padding:5px 8px 28px}.logo{width:44px;height:44px;border-radius:15px;background:linear-gradient(135deg,var(--purple),var(--cyan));display:grid;place-items:center;color:#110c1c;font-weight:900;font-size:20px;box-shadow:0 8px 30px #8e5cff55}.brand strong{font-size:17px;letter-spacing:1px}.brand small{display:block;color:var(--muted);font-size:11px}.nav{display:grid;gap:7px}.nav button{padding:12px 14px;text-align:right;background:transparent;color:var(--muted);border-radius:12px;display:flex;align-items:center;gap:12px}.nav button.active,.nav button:hover{background:linear-gradient(90deg,#8d5cff26,#54d7e911);color:white}.nav i{font-style:normal;width:22px;text-align:center;font-size:17px}.sidefoot{position:absolute;bottom:22px;right:18px;left:18px;color:var(--muted);font-size:11px;border-top:1px solid var(--line);padding-top:15px}.main{padding:28px clamp(18px,4vw,52px);max-width:1500px;width:100%;margin:auto}.top{display:flex;justify-content:space-between;align-items:center;gap:16px;margin-bottom:28px}.eyebrow{color:var(--cyan);font-size:12px;font-weight:700;letter-spacing:1px}.top h1{margin:3px 0;font-size:26px}.sub{color:var(--muted);font-size:13px}.user{display:flex;align-items:center;gap:10px;background:var(--panel);border:1px solid var(--line);border-radius:14px;padding:8px 12px}.avatar{width:34px;height:34px;border-radius:50%;background:var(--panel2)}.btn{padding:10px 16px;border-radius:11px;color:white;background:linear-gradient(120deg,#8f5cff,#6b65d9);font-weight:700}.btn.secondary{background:var(--panel2);border:1px solid var(--line)}.btn.danger{background:#7c293d}.btn:disabled{opacity:.45;cursor:not-allowed}.grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px}.stat,.card{background:linear-gradient(145deg,#191525,#12101a);border:1px solid var(--line);border-radius:18px;padding:18px}.stat small{color:var(--muted)}.stat strong{display:block;font-size:27px;margin-top:8px}.stat .ico{float:left;color:var(--cyan);font-size:22px}.card{margin-top:16px}.card h2{font-size:17px;margin:0 0 5px}.card p{margin:0 0 16px;color:var(--muted);font-size:12px}.two{display:grid;grid-template-columns:1fr 1fr;gap:15px}.field{display:grid;gap:6px;margin-bottom:13px}.field label{font-size:12px;color:#c7bfd5}.field input,.field select,.field textarea{width:100%;border:1px solid var(--line);background:#0e0c15;color:white;padding:11px 12px;border-radius:10px;outline:none}.field input:focus,.field select:focus,.field textarea:focus{border-color:var(--purple)}.field textarea{min-height:82px;resize:vertical}.row{display:flex;gap:10px;align-items:center;flex-wrap:wrap}.muted{color:var(--muted)}.status{display:inline-flex;align-items:center;gap:7px;font-size:12px;color:var(--green)}.dot{width:8px;height:8px;border-radius:50%;background:var(--green);box-shadow:0 0 12px var(--green)}.section{display:none}.section.active{display:block}.notice{padding:12px 14px;border:1px solid #4b3a68;background:#20182e;border-radius:12px;color:#d8c9f2;font-size:12px;margin:12px 0}.toast{position:fixed;bottom:22px;left:22px;background:#201a2d;border:1px solid var(--line);border-radius:12px;padding:12px 18px;display:none;z-index:9}.toast.show{display:block}.table{width:100%;border-collapse:collapse;font-size:12px}.table td,.table th{padding:10px;border-bottom:1px solid var(--line);text-align:right}.table th{color:var(--muted)}.login{min-height:100vh;display:grid;place-items:center;padding:22px}.loginbox{width:min(460px,100%);text-align:center;background:#15111f;border:1px solid var(--line);border-radius:24px;padding:38px;box-shadow:0 30px 100px #0008}.loginbox .logo{margin:0 auto 16px;width:64px;height:64px;font-size:27px}.loginbox h1{font-size:25px;margin:8px}.loginbox p{color:var(--muted);font-size:13px;line-height:2}.hidden{display:none!important}
@media(max-width:900px){.shell{grid-template-columns:1fr}.side{height:auto;position:relative;padding:12px 15px;border-left:0;border-bottom:1px solid var(--line)}.brand{padding:0 5px 10px}.nav{display:flex;overflow:auto}.nav button{white-space:nowrap;padding:9px 12px}.sidefoot{display:none}.main{padding:20px 14px}.grid{grid-template-columns:repeat(2,minmax(0,1fr))}.two{grid-template-columns:1fr}.top{align-items:flex-start;flex-direction:column}.top h1{font-size:22px}}
</style>
</head>
<body>
<div id="login" class="login"><div class="loginbox"><div class="logo">S</div><div class="eyebrow">SAYTARA EDITS</div><h1>SAYTARA CONTROL</h1><p id="loginText">لوحة التحكم الخاصة بسيرفرك. سجّل دخولك بديسكورد عشان نتحقق من صلاحياتك.</p><a class="btn" href="/dashboard/login" style="display:inline-block;text-decoration:none;margin-top:10px">الدخول باستخدام Discord</a></div></div>
<div id="app" class="shell hidden">
<aside class="side"><div class="brand"><div class="logo">S</div><div><strong>SAYTARA CONTROL</strong><small>إدارة السيرفر والبوت</small></div></div>
<nav class="nav">
<button class="active" data-page="home"><i>⌂</i> الرئيسية</button>
<button data-page="members"><i>♟</i> الأعضاء</button>
<button data-page="moderation"><i>🛡</i> الإدارة والعقوبات</button>
<button data-page="roles"><i>♙</i> الأعضاء والرتب</button>
<button data-page="logs"><i>▤</i> سجلات الإدارة</button>
<button data-page="levels"><i>⭐</i> نظام اليفل</button>
<button data-page="games"><i>🎮</i> الألعاب</button>
<button data-page="voice"><i>🎧</i> الرومات الصوتية</button>
<button data-page="messages"><i>✉</i> إرسال رسالة</button>
<button data-page="botsettings"><i>⚙</i> إعدادات البوت</button>
<button data-page="shortcuts"><i>⌨</i> الاختصارات والأوامر</button>
<button data-page="commands"><i>☷</i> كل أوامر البوت</button>
<button data-page="serverconfig"><i>⚙</i> إعدادات السيرفر</button>
<button data-page="jointocreate"><i>🎧</i> Join to Create</button>
<button data-page="counters"><i>📊</i> إحصائيات السيرفر</button>
</nav><div class="sidefoot">SAYTARA CONTROL · لوحة خاصة وآمنة</div></aside>
<main class="main"><header class="top"><div><div class="eyebrow">CONTROL CENTER / SAYTARA</div><h1 id="pageTitle">الرئيسية</h1><div class="sub" id="guildName">جاري تحميل بيانات السيرفر...</div></div><div class="user"><img id="avatar" class="avatar" alt=""><div><strong id="userName">Admin</strong><div class="sub">مدير لوحة التحكم</div></div><button id="logout" class="btn secondary">خروج</button></div></header>
<section id="home" class="section active"><div class="grid">
<div class="stat"><span class="ico">◉</span><small>حالة البوت</small><strong id="botStatus">...</strong><span class="status"><span class="dot"></span> متصل</span></div>
<div class="stat"><span class="ico">♙</span><small>أعضاء السيرفر</small><strong id="memberCount">—</strong></div>
<div class="stat"><span class="ico">⌘</span><small>أوامر البوت</small><strong id="commandCount">—</strong></div>
<div class="stat"><span class="ico">◷</span><small>مدة التشغيل</small><strong id="uptime">—</strong></div>
</div><div class="two"><div class="card"><h2>حالة النظام</h2><p>معلومات مباشرة من خدمة البوت على Railway</p><div id="systemInfo" class="muted">تحميل...</div></div><div class="card"><h2>اختصارات سريعة</h2><p>أهم أدوات الإدارة في مكان واحد</p><div class="row"><button class="btn" data-jump="moderation">إجراء إداري</button><button class="btn secondary" data-jump="logs">إعدادات السجلات</button></div></div></div></section>
<section id="members" class="section"><div class="card"><div class="row" style="justify-content:space-between"><div><h2>أعضاء السيرفر</h2><p>عرض الأعضاء وإدارة العضويات والرتب من لوحة واحدة.</p></div><button class="btn secondary" id="refreshMembers">تحديث القائمة</button></div><div class="field"><label>بحث بالاسم أو اسم المستخدم أو ID</label><input id="memberSearch" placeholder="اكتب اسم العضو أو Discord ID..."></div><div class="muted" id="memberCountLabel">جاري تحميل الأعضاء...</div><div style="overflow:auto;margin-top:12px"><table class="table"><thead><tr><th>العضو</th><th>الرتب</th><th>تاريخ الانضمام</th><th>إجراءات</th></tr></thead><tbody id="membersTable"><tr><td colspan="4">جاري التحميل...</td></tr></tbody></table></div><div class="row" style="justify-content:flex-end;margin-top:14px"><span class="muted" id="memberPageLabel">صفحة 1</span><button class="btn secondary" id="nextMembers">تحميل المزيد</button></div><div class="notice">الإجراءات الإدارية تظل خاضعة لصلاحياتك ورتبتك ورتبة البوت داخل Discord.</div></div></section>
<section id="commands" class="section"><div class="card"><h2>دليل أوامر SAYTARA بالكامل</h2><p>قائمة مباشرة بكل أوامر Slash المحمّلة في البوت، مع التصنيف والوصف والخيارات المطلوبة. الأوامر الحساسة تظل محكومة بصلاحيات Discord.</p><div class="two"><div class="field"><label>بحث عن أمر</label><input id="commandSearch" placeholder="اسم الأمر أو وصفه..."></div><div class="field"><label>التصنيف</label><select id="commandCategory"><option value="">كل التصنيفات</option></select></div></div><div class="muted" id="commandCatalogCount">تحميل الأوامر...</div><div id="commandCatalog" class="two" style="margin-top:12px"></div></div></section>
<section id="serverconfig" class="section"><div class="card"><h2>إعدادات السيرفر الأساسية</h2><p>تحكم في الترحيب التلقائي ورتبة العضو الجديد ونظام أعياد الميلاد. التغييرات تُحفظ في إعدادات السيرفر الدائمة.</p><div class="two"><div class="field"><label>قناة الترحيب</label><select id="welcomeChannel"><option value="">بدون قناة</option></select></div><div class="field"><label>رتبة تلقائية للعضو الجديد</label><select id="autoRole"><option value="">بدون رتبة تلقائية</option></select></div><div class="field"><label>قناة أعياد الميلاد</label><select id="birthdayChannel"><option value="">بدون قناة</option></select></div><div class="field"><label>رتبة عيد الميلاد (اختياري)</label><select id="birthdayRole"><option value="">بدون رتبة</option></select></div></div><div class="field"><label>رسالة الترحيب</label><textarea id="welcomeMessage" maxlength="1800" placeholder="Welcome {user} to {server}!"></textarea><span class="muted">المتغيرات المتاحة: {user} و {server}</span></div><button class="btn" id="saveServerSettings">حفظ إعدادات السيرفر</button><span class="muted" id="serverSettingsStatus"></span></div>
<div class="card"><h2>🚀 رسالة شكر الـ Server Boost</h2><p>بدّل رسالة Discord الافتراضية بإعلان شكر مميز يحمل صورة بروفايل العضو الذي دعم السيرفر.</p>
<div class="field"><label>قناة إشعارات الـ Boost</label><select id="boostChannel"><option value="">إيقاف إشعارات الـ Boost</option></select></div>
<div class="field"><label>رسالة الشكر</label><textarea id="boostMessage" maxlength="1800" rows="5" placeholder="شكراً {user} على دعمك لسيرفر {server}! ❤️"></textarea><span class="muted">المتغيرات: {user} منشن العضو، {username} اسمه، {server} اسم السيرفر. سيظهر أفاتار العضو تلقائياً في الرسالة.</span></div>
<button class="btn" id="saveBoostSettings">حفظ إعدادات الـ Boost</button><span class="muted" id="boostSettingsStatus"></span>
<div class="notice">ملاحظة: Discord لا يسمح بإخفاء رسالة النظام الأصلية التي تظهر لكل الأعضاء؛ البوت سيضيف رسالة شكر مخصصة بجانبها.</div>
</div>
<div class="card"><h2>معلومات وحدود التحكم</h2><p>أي إعداد أو إجراء غير مدعوم من Discord API أو غير موجود في نسخة البوت الحالية لن يظهر كتحكم وهمي. هنضيف لكل نظام واجهته الفعلية بعد ربطه بخدمته.</p><div class="notice">الصلاحيات وترتيب الرتب في Discord تظل هي المرجع النهائي، ولا يمكن للوحة تجاوزها.</div></div></section>
<section id="jointocreate" class="section">
<div class="card"><h2>إعدادات Join to Create</h2><p>تحكم في قنوات الإنشاء والاسم الافتراضي وحدود الرومات وجودة الصوت.</p>
<div class="two">
<div class="field"><label>حالة النظام</label><select id="jtcEnabled"><option value="true">مفعّل</option><option value="false">متوقف</option></select></div>
<div class="field"><label>حد الأعضاء الافتراضي (0 = بدون حد)</label><input id="jtcLimit" type="number" min="0" max="99"></div>
<div class="field"><label>Bitrate الافتراضي (kbps)</label><input id="jtcBitrate" type="number" min="8" max="384"></div>
<div class="field"><label>قالب اسم الروم</label><input id="jtcTemplate" maxlength="90" placeholder="{username}'s Room"></div>
</div>
<div class="field"><label>قنوات Join to Create (يمكن اختيار أكثر من قناة)</label><select id="jtcTriggers" multiple size="6" style="min-height:130px"></select></div>
<button class="btn" id="saveJtc">حفظ إعدادات Join to Create</button><span class="muted" id="jtcStatus"></span>
<div class="notice">المتغيرات المتاحة في الاسم: {username} و {displayName}. لا تغيّر الإعدادات المحفوظة لأصحاب الرومات الحاليين.</div>
</div>
<div class="card"><h2>رسالة التحكم داخل شات الروم</h2><p>عدّل شكل رسالة SAYTARA التي تظهر تلقائياً داخل شات كل روم جديد. اترك رابط الصورة فارغاً لاستخدام صورة السيرفر.</p>
<div class="two">
<div class="field"><label>عنوان الرسالة</label><input id="jtcPanelTitle" maxlength="256" placeholder="🎧 SAYTARA | Temporary Voice"></div>
<div class="field"><label>النص أسفل العنوان</label><input id="jtcPanelFooter" maxlength="2048" placeholder="SAYTARA Voice System"></div>
<div class="field"><label>لون الـ Embed</label><input id="jtcPanelColor" type="color" value="#8B5CF6" style="height:46px;padding:5px"></div>
<div class="field"><label>رابط صورة الرسالة (اختياري)</label><input id="jtcPanelImage" type="url" maxlength="1000" placeholder="https://example.com/image.png"></div>
</div>
<div class="field"><label>وصف الرسالة</label><textarea id="jtcPanelDescription" maxlength="4096" rows="4" placeholder="أهلاً بيك في رومك الخاص! استخدم الأزرار بالأسفل للتحكم في الروم."></textarea><span class="muted">تقدر تستخدم {owner} لمنشن صاحب الروم، و {username} لاسمه، و {server} لاسم السيرفر.</span></div>
<div class="two">
<div class="card" style="margin-top:0"><h2>معاينة الرسالة</h2><div id="jtcPreviewCard" style="background:#0e0c15;border:1px solid var(--line);border-right:4px solid #8B5CF6;border-radius:10px;padding:14px"><strong id="jtcPreviewTitle">🎧 SAYTARA | Temporary Voice</strong><div id="jtcPreviewDescription" style="white-space:pre-wrap;color:#c9c2d4;font-size:13px;margin-top:8px">أهلاً بيك في رومك الخاص!</div><img id="jtcPreviewImage" alt="" style="display:none;width:100%;max-height:180px;object-fit:cover;border-radius:8px;margin-top:10px"><div id="jtcPreviewFooter" class="muted" style="font-size:11px;margin-top:10px">SAYTARA Voice System</div></div></div>
<div class="card" style="margin-top:0"><h2>أزرار التحكم</h2><p>الأزرار الحالية ستظل تعمل بنفس وظائفها.</p><div class="row"><span>🔒 Lock / Unlock</span><span>👁 Hide / Show</span><span>✏️ Rename</span><span>👥 Set Limit</span><span>🎚 Bitrate</span><span>👑 Transfer Owner</span><span>🛡 Trust / Untrust</span><span>⛔ Block / Unblock</span></div></div>
</div>
<button class="btn" id="saveJtcPanel">حفظ رسالة التحكم</button><span class="muted" id="jtcPanelStatus"></span>
</div></section>
<section id="counters" class="section"><div class="card"><h2>عدادات السيرفر الصوتية</h2><p>اربط قناة صوتية بعدد الأعضاء أو البوتات ليحدّث البوت اسمها تلقائياً.</p><div class="two"><div class="field"><label>القناة الصوتية الموجودة</label><select id="counterChannel"></select></div><div class="field"><label>نوع العداد</label><select id="counterType"><option value="members">الأعضاء + البوتات</option><option value="members_only">الأعضاء فقط</option><option value="bots">البوتات فقط</option></select></div></div><div class="row"><button class="btn" id="addCounter">إضافة العداد</button><button class="btn secondary" id="refreshCounters">تحديث</button></div><div id="counterList" style="margin-top:14px">تحميل العدادات...</div></div></section>
<section id="botsettings" class="section"><div class="card"><h2>هوية البوت</h2><p>غيّر اسم وصورة حساب البوت نفسه. التغيير يظهر في كل السيرفرات التي يوجد بها البوت، وقد تفرض Discord فترة انتظار بين تغييرات الاسم والصورة.</p><div class="row" style="align-items:center;margin-bottom:16px"><img id="botProfileAvatar" src="" alt="صورة البوت" style="width:76px;height:76px;border-radius:50%;object-fit:cover;background:var(--panel2)"><div><strong id="botProfileCurrentName">SAYTARA</strong><div class="muted">الصورة والاسم الحاليان</div></div></div><div class="field"><label>اسم البوت الجديد</label><input id="botProfileName" maxlength="32" placeholder="اكتب اسم البوت الجديد"></div><div class="field"><label>الصورة الجديدة</label><input id="botProfileImage" type="file" accept="image/png,image/jpeg,image/webp,image/gif"><span class="muted">PNG أو JPG أو WEBP أو GIF · بحد أقصى 3MB</span></div><button class="btn" id="saveBotProfile">حفظ بيانات البوت</button><div class="notice">ملاحظة: هذا يغيّر اسم وصورة مستخدم البوت على Discord، وليس اسم البوت داخل هذه اللوحة فقط.</div></div></section>
<section id="shortcuts" class="section">
 <div class="card"><h2>اختصارات البوت الموجودة</h2><p>دي الاختصارات الحالية ومعنى كل واحد والأمر اللي بينفذه. تقدر تغيّر الأمر المرتبط بأي اختصار وتحفظه للسيرفر ده فقط.</p><div id="shortcutBuiltin" class="muted">تحميل الاختصارات...</div></div>
 <div class="card"><h2>إضافة اختصار جديد</h2><p>الاختصار يقدر يشغّل أي أمر موجود في البوت مع وسائط ثابتة، أو يرسل رسالة من اختيارك. استخدم بادئة السيرفر الحالية عند الكتابة في Discord.</p>
 <div class="two"><div class="field"><label>اسم الاختصار (من غير بادئة)</label><input id="shortcutAlias" maxlength="32" placeholder="مثال: قوانين"></div><div class="field"><label>وصف الاختصار</label><input id="shortcutDescription" maxlength="100" placeholder="مثال: عرض قوانين السيرفر"></div></div>
 <div class="field"><label>نوع الاختصار</label><select id="shortcutAction"><option value="command">تشغيل أمر من البوت</option><option value="message">إرسال رسالة مخصصة</option></select></div>
 <div id="shortcutCommandFields"><div class="field"><label>الأمر الذي سيتم تشغيله</label><select id="shortcutCommand"></select></div><div class="field"><label>وسائط ثابتة (اختياري)</label><input id="shortcutArgs" maxlength="250" placeholder="مثال: list أو 10"></div><p class="muted">أي كلام تكتبه بعد الاختصار في Discord سيتم إرساله للأمر بعد الوسائط الثابتة.</p></div>
 <div id="shortcutMessageFields" class="hidden"><div class="field"><label>الرسالة التي يرسلها البوت</label><textarea id="shortcutResponse" maxlength="2000" placeholder="اكتب الرسالة..."></textarea><p class="muted">متغيرات ممكن تستخدمها: {user} منشن العضو، {server} اسم السيرفر، {channel} منشن القناة.</p></div></div>
 <button class="btn" id="addShortcut">إضافة الاختصار</button><span class="muted" id="shortcutStatus"></span></div>
 <div class="card"><h2>اختصاراتك المخصصة</h2><div id="shortcutCustomList" class="muted">—</div></div>
 </section>
 <section id="messages" class="section"><div class="card"><h2>إرسال رسالة باسم البوت</h2><p>اختار أي قناة نصية واكتب الرسالة التي تريد أن يرسلها SAYTARA. المنشنات الجماعية مقفولة افتراضياً للحماية.</p><div class="field"><label>القناة</label><select id="messageChannel"></select></div><div class="field"><label>نص الرسالة (حتى 2000 حرف)</label><textarea id="messageContent" maxlength="2000" rows="6" placeholder="اكتب رسالتك هنا..."></textarea></div><div class="row"><button class="btn" id="sendMessage">إرسال الآن</button><span class="muted" id="messageLength">0 / 2000</span></div><div class="notice">الرسالة ستظهر من حساب البوت. لن يتم تفعيل @everyone أو @here تلقائياً.</div></div></section>
<section id="moderation" class="section"><div class="card"><h2>تنفيذ عقوبة</h2><p>كل إجراء يخضع لصلاحيات Discord وترتيب الرتب، ويتم تسجيله باسم حسابك.</p><div class="two"><div class="field"><label>Discord User ID</label><input id="targetId" placeholder="مثال: 123456789012345678"></div><div class="field"><label>نوع الإجراء</label><select id="action"><option value="timeout">تايم / Timeout</option><option value="kick">طرد / Kick</option><option value="ban">حظر / Ban</option><option value="untimeout">فك التايم</option></select></div></div><div class="two"><div class="field" id="durationField"><label>مدة التايم</label><select id="duration"><option value="300000">5 دقائق</option><option value="600000">10 دقائق</option><option value="1800000">30 دقيقة</option><option value="3600000">ساعة</option><option value="21600000">6 ساعات</option><option value="86400000">يوم</option><option value="604800000">أسبوع</option><option value="2419200000">28 يوم</option></select></div><div class="field"><label>السبب</label><input id="reason" placeholder="اكتب سبب الإجراء"></div></div><button class="btn danger" id="moderate">تنفيذ الإجراء</button><div class="notice">تنبيه: الحظر والطرد والتايم إجراءات مباشرة على السيرفر. راجع الـ ID والسبب قبل التنفيذ.</div></div></section>
<section id="roles" class="section"><div class="card"><h2>إدارة الرتب</h2><p>كل رتب السيرفر وعدد الأعضاء الحاصلين على كل رتبة. اضغط عرض الأعضاء لمعرفة من يحمل الرتبة.</p><div class="row"><button class="btn secondary" id="refreshRoles">تحديث الرتب والأعضاء</button><span class="muted" id="rolesCount"></span></div><div id="rolesList" style="margin-top:12px">تحميل الرتب...</div></div><div class="card"><h2>إضافة أو إزالة رتبة</h2><div class="two"><div class="field"><label>Discord User ID</label><input id="roleUserId" placeholder="ID العضو"></div><div class="field"><label>الرتبة</label><select id="roleId"><option value="">تحميل الرتب...</option></select></div></div><div class="row"><button class="btn" id="addRole">إضافة الرتبة</button><button class="btn danger" id="removeRole">إزالة الرتبة</button></div><div id="roleMembers" class="muted" style="margin-top:12px"></div></div><div class="card"><h2>معلومة مهمة</h2><p>لا يمكن للموقع تجاوز صلاحيات Discord أو رتبة البوت. لو الرتبة أعلى من رتبة البوت، لازم ترفع رتبة البوت من إعدادات السيرفر.</p></div></section>
<section id="logs" class="section"><div class="card"><h2>قنوات سجلات الإدارة</h2><p>حدد القناة التي يستقبل فيها كل نوع من سجلات البوت. التغييرات تُحفظ في قاعدة بيانات السيرفر.</p><div id="logFields" class="two"></div><div class="row"><button class="btn" id="saveLogs">حفظ الإعدادات</button><span class="muted" id="logStatus"></span></div></div></section>
<section id="levels" class="section">
<div class="card"><h2>إعدادات نظام اليفل</h2><p>تحكم في اكتساب XP ورسائل الترقية ومكافآت الرتب.</p>
<div class="two">
<div class="field"><label>حالة النظام</label><select id="levelEnabled"><option value="true">مفعّل</option><option value="false">متوقف</option></select></div>
<div class="field"><label>الوقت بين احتساب XP (ثانية)</label><input id="levelCooldown" type="number" min="0" max="3600"></div>
<div class="field"><label>أقل XP للرسالة</label><input id="xpMin" type="number" min="1" max="1000"></div>
<div class="field"><label>أعلى XP للرسالة</label><input id="xpMax" type="number" min="1" max="1000"></div>
<div class="field"><label>مضاعف XP</label><input id="xpMultiplier" type="number" min="0.1" max="10" step="0.1"></div>
<div class="field"><label>قناة إعلان الترقية</label><select id="levelChannel"></select></div>
</div>
<div class="field"><label>رسالة الترقية (المتغيرات: {user} و {level} و {xp})</label><input id="levelMessage" maxlength="1800"></div>
<div class="field"><label><input id="announceLevel" type="checkbox" style="width:auto"> إرسال رسالة عند الترقية</label></div>
<button class="btn" id="saveLevels">حفظ إعدادات اليفل</button><span class="muted" id="levelStatus"></span>
</div>
<div class="card"><h2>مكافآت الرتب</h2><p>اربط رقم Level برتبة يحصل عليها العضو تلقائياً عند الوصول إليه.</p>
<div class="two"><div class="field"><label>Level</label><input id="rewardLevel" type="number" min="1" max="1000" placeholder="مثال: 10"></div><div class="field"><label>الرتبة</label><select id="rewardRole"></select></div></div>
<div class="row"><button class="btn" id="addReward">إضافة مكافأة</button><button class="btn secondary" id="refreshRewards">تحديث القائمة</button></div><div id="rewardList" class="muted" style="margin-top:12px">—</div>
</div>
<div class="card"><h2>ترتيب أعلى الأعضاء</h2><p>أفضل 20 عضو حسب إجمالي XP.</p><div id="levelLeaderboard" class="muted">تحميل...</div></div>
<div class="card"><h2>تعديل مستوى عضو</h2><div class="two"><div class="field"><label>Discord User ID</label><input id="levelUserId" placeholder="ID العضو"></div><div class="field"><label>الإجراء</label><select id="levelAction"><option value="set">تعيين Level</option><option value="add">إضافة Levels</option><option value="remove">خصم Levels</option></select></div><div class="field"><label>القيمة</label><input id="levelAmount" type="number" min="0" max="1000"></div></div><button class="btn" id="applyLevel">تطبيق</button></div>
</section>
<section id="games" class="section"><div class="card"><h2>لعبة العدّ</h2><p>حدد قناة اللعبة ونظام العدّ، وتابع الرقم التالي وأفضل سلسلة.</p>
<div class="two"><div class="field"><label>حالة اللعبة</label><select id="countEnabled"><option value="true">مفعّلة</option><option value="false">متوقفة</option></select></div><div class="field"><label>قناة اللعبة</label><select id="countChannel"></select></div><div class="field"><label>نظام العدّ</label><select id="countSystem"><option value="decimal">عشري 0-9</option><option value="binary">ثنائي</option><option value="hexadecimal">سداسي عشري</option><option value="base36">Base36</option><option value="roman">أرقام رومانية</option><option value="alphabet">حروف</option><option value="math">مسائل حسابية</option></select></div></div>
<div id="countStatus" class="notice">تحميل حالة اللعبة...</div>
<div class="row"><button class="btn" id="saveCounting">حفظ وتشغيل اللعبة</button><button class="btn danger" id="disableCounting">إيقاف اللعبة</button><button class="btn secondary" id="resetCounting">إعادة ضبط من 1</button></div>
</div>
<div class="card"><h2>الألعاب الموجودة في البوت</h2><p>الألعاب والأوامر الترفيهية المسجلة في نسخة SAYTARA الحالية.</p><div id="gameCatalog" class="two">تحميل...</div></div><div class="card"><h2>حالة لعبة المافيا</h2><div class="field"><label>قناة بدء لعبة المافيا</label><select id="mafiaChannel"></select></div><div class="row"><button class="btn" id="startMafia">بدء لعبة المافيا</button><button class="btn danger" id="cancelMafia" disabled>إلغاء اللعبة الحالية</button></div><div id="mafiaStatus" class="notice">تحميل حالة اللعبة...</div></div>
<div class="card"><h2>🎬 SAYTARA EDIT BATTLE</h2><p>تحدي إيديتس أسبوعي أو فوري: يختار البوت ثيم عشوائي، يستقبل روابط المشاركات، ثم يفتح التصويت ويحسب نقاط الفائزين.</p><div class="field"><label>قناة التحدي</label><select id="saytaraGameChannel"></select></div><div class="row"><button class="btn" id="startEditBattle">بدء تحدي الإيديت</button><button class="btn danger" id="stopSaytaraGame">إيقاف اللعبة النشطة</button></div><div class="notice" id="editBattleStatus">تحميل حالة التحدي...</div><p class="muted">أوامر Discord: <code>!editbattle</code> لبدء التحدي، <code>!تسليم رابط</code> للمشاركة، <code>!تصويت</code> لفتح التصويت.</p></div>
<div class="card"><h2>🧠 SAYTARA MIND GAMES</h2><p>أسئلة ذكاء ومعلومات عامة للمجتمع كله. كل إجابة صحيحة تمنح 20 نقطة.</p><div class="field"><label>قناة الأسئلة</label><select id="mindGamesChannel"></select></div><div class="row"><button class="btn" id="startMindGames">تشغيل جولة أسئلة</button></div><div class="notice" id="mindGamesStatus">تحميل حالة اللعبة...</div><p class="muted">أمر Discord: <code>!mindgames</code> أو <code>!سؤال</code>. لعرض النقاط: <code>!نقاط</code>.</p></div>

<div class="card"><h2>🎞️ ألعاب التخمين المخصصة</h2><p>أضف أفلامك وإيموجيزك وصور الأفلام أو المسلسلات بنفسك. الأسئلة تُحفظ في قاعدة بيانات السيرفر وتظهر عشوائياً للاعبين.</p>
<div class="field"><label>قناة تشغيل ألعاب التخمين</label><select id="customGamesChannel"></select></div>
<div class="two">
 <div class="card" style="margin:0"><h2>😀 خمن الفيلم من الإيموجي</h2><div class="field"><label>اسم الفيلم</label><input id="customEmojiFilm" maxlength="100" placeholder="مثال: عسل أسود"></div><div class="field"><label>الإيموجيز</label><input id="customEmojiValue" maxlength="200" placeholder="مثال: 🍯 ⚫ 😂"></div><button class="btn" id="addCustomEmoji">إضافة لغز</button><div id="customEmojiList" class="muted" style="margin-top:12px">تحميل...</div></div>
 <div class="card" style="margin:0"><h2>🖼️ خمن الفيلم أو المسلسل من الصورة</h2><div class="field"><label>اسم الفيلم أو المسلسل (الإجابة)</label><input id="customImageTitle" maxlength="100" placeholder="مثال: بالطو"></div><div class="field"><label>اختار صورة من جهازك</label><input id="customImageFile" type="file" accept="image/png,image/jpeg,image/webp,image/gif"></div><div class="notice">الصورة تُرفع إلى قناة تخزين خاصة مخفية عن أعضاء السيرفر. الحد الأقصى 3.5MB للصورة.</div><button class="btn" id="addCustomImage">رفع الصورة وإضافة السؤال</button><div id="customImageList" class="muted" style="margin-top:12px">تحميل...</div></div>
</div>
<div class="row" style="margin-top:14px"><button class="btn" id="startCustomEmojiGame">تشغيل خمن الفيلم بالإيموجي</button><button class="btn secondary" id="startCustomImageGame">تشغيل خمن الفيلم/المسلسل بالصورة</button></div>
</div>
<div class="card"><h2>🏆 ترتيب نقاط الألعاب</h2><div id="saytaraGameLeaderboard" class="muted">تحميل...</div></div></section>
<section id="voice" class="section"><div class="card"><h2>التحكم في الروم الصوتي</h2><p>اختار أي روم صوتي في السيرفر وخلي البوت يدخل فيه. وضع 24/7 يمنعه من الخروج عند انتهاء الموسيقى أو الـ Queue.</p>
<div class="field"><label>الروم الصوتي</label><select id="voiceChannel"></select></div>
<div class="row"><button class="btn" id="joinVoice">دخول الروم وتفعيل 24/7</button><button class="btn danger" id="leaveVoice">خروج من الروم</button><button class="btn secondary" id="refreshVoice">تحديث الحالة</button></div>
<div class="notice" id="voiceStatus">تحميل حالة الاتصال...</div>
</div></section>
</main></div><div id="toast" class="toast"></div>
<script>
const $=id=>document.getElementById(id);let metadata=null;
async function api(path,options={}){const res=await fetch('/dashboard/api'+path,{credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.headers||{})},...options});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||'حدث خطأ في الطلب');return data}
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),3500)}
function duration(ms){const s=Math.floor(ms/1000);if(s<60)return s+' ثانية';if(s<3600)return Math.floor(s/60)+' دقيقة';if(s<86400)return Math.floor(s/3600)+' ساعة';return Math.floor(s/86400)+' يوم'}
function showPage(page){document.querySelectorAll('.section').forEach(x=>x.classList.toggle('active',x.id===page));document.querySelectorAll('.nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===page));$('pageTitle').textContent=({home:'الرئيسية',members:'الأعضاء',moderation:'الإدارة والعقوبات',roles:'الأعضاء والرتب',logs:'سجلات الإدارة',levels:'نظام اليفل',games:'الألعاب',voice:'الرومات الصوتية',messages:'إرسال رسالة',botsettings:'إعدادات البوت',shortcuts:'الاختصارات والأوامر',commands:'كل أوامر البوت',serverconfig:'إعدادات السيرفر',jointocreate:'Join to Create',counters:'إحصائيات السيرفر'})[page]||'الرئيسية';if(page==='members'&&!membersLoaded)loadMembers(true);if(page==='roles')loadRoles().catch(e=>toast(e.message));if(page==='games')loadGames().catch(e=>toast(e.message));if(page==='botsettings')loadBotProfile().catch(e=>toast(e.message));if(page==='shortcuts')loadShortcuts().catch(e=>toast(e.message));if(page==='commands')loadCommandCatalog().catch(e=>toast(e.message));if(page==='serverconfig')loadServerSettings().catch(e=>toast(e.message));if(page==='jointocreate')loadJtc().catch(e=>toast(e.message));if(page==='counters')loadCounters().catch(e=>toast(e.message))}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>showPage(b.dataset.page));document.querySelectorAll('[data-jump]').forEach(b=>b.onclick=()=>showPage(b.dataset.jump));
async function load(){if(new URLSearchParams(location.search).get('setup')==='required')$('loginText').textContent='لازم نكمل إعداد تسجيل دخول Discord بإضافة OAuth Client Secret و Session Secret في Railway Variables.';try{const s=await api('/session');if(!s.authenticated){$('login').classList.remove('hidden');return}
$('login').classList.add('hidden');$('app').classList.remove('hidden');$('userName').textContent=s.user.username;$('avatar').src=s.user.avatar||'';const d=await api('/overview');$('guildName').textContent=d.guild.name;$('memberCount').textContent=d.guild.memberCount.toLocaleString('en-US');$('commandCount').textContent=d.bot.commandCount;$('botStatus').textContent=d.bot.ready?'Online':'Offline';$('uptime').textContent=duration(d.bot.uptime);$('systemInfo').textContent='قاعدة البيانات: '+d.bot.database+' · السيرفر: '+d.guild.name;
metadata=await api('/metadata');$('roleId').innerHTML=metadata.roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join('');const opts='<option value="">بدون تحديد</option>'+metadata.channels.map(c=>'<option value="'+c.id+'"># '+escapeHtml(c.name)+'</option>').join('');const keys=[['audit','السجل العام'],['voice','سجل الصوت'],['warnings','سجل التحذيرات'],['bans','سجل الحظر'],['kicks','سجل الطرد'],['timeouts','سجل التايم'],['roles','سجل الرتب']];$('logFields').innerHTML=keys.map(([k,label])=>'<div class="field"><label>'+label+'</label><select data-log="'+k+'">'+opts+'</select></div>').join('');keys.forEach(([k])=>{const el=document.querySelector('[data-log="'+k+'"]');el.value=d.settings.logging?.channels?.[k]||''});}catch(e){$('login').classList.remove('hidden');$('loginText').textContent=e.message}}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
let membersLoaded=false, memberRows=[], memberAfter=null, memberPage=1, memberHasMore=false, memberLoading=false;
async function loadMembers(reset=false,search=''){if(memberLoading)return;memberLoading=true;if(reset){memberRows=[];memberAfter=null;memberPage=1;$('membersTable').innerHTML='<tr><td colspan="4">جاري تحميل الأعضاء...</td></tr>'}try{const q=new URLSearchParams({limit:'100'});if(search)q.set('search',search);else if(memberAfter)q.set('after',memberAfter);const d=await api('/members?'+q.toString());memberRows=reset?d.members:[...memberRows,...d.members];memberAfter=d.nextAfter;memberHasMore=d.hasMore;membersLoaded=true;renderMembers()}catch(e){$('membersTable').innerHTML='<tr><td colspan="4">'+escapeHtml(e.message)+'</td></tr>'}finally{memberLoading=false;$('nextMembers').disabled=!memberHasMore;$('memberPageLabel').textContent='صفحة '+memberPage}}
function renderMembers(){const term=$('memberSearch').value.trim().toLowerCase();const filtered=memberRows.filter(m=>[m.username,m.displayName,m.id,...m.roles.map(r=>r.name)].join(' ').toLowerCase().includes(term));$('memberCountLabel').textContent='تم تحميل '+memberRows.length+' عضو'+(memberHasMore?' · توجد نتائج أخرى':' · نهاية القائمة');$('membersTable').innerHTML=filtered.length?filtered.map(m=>'<tr><td><div class="row"><img src="'+escapeHtml(m.avatar||'')+'" style="width:32px;height:32px;border-radius:50%" alt=""><div><strong>'+escapeHtml(m.displayName)+'</strong><div class="muted">'+escapeHtml(m.username)+' · '+m.id+(m.bot?' · BOT':'')+'</div></div></div></td><td>'+escapeHtml(m.roles.map(r=>r.name).join('، ')||'بدون رتب')+'</td><td>'+escapeHtml(m.joinedAt?new Date(m.joinedAt).toLocaleDateString('ar-EG'):'—')+'</td><td><div class="row"><button class="btn secondary" data-member-action="roles" data-id="'+m.id+'">إدارة الرتب</button><button class="btn secondary" data-member-action="timeout" data-id="'+m.id+'">تايم</button><button class="btn secondary" data-member-action="kick" data-id="'+m.id+'">طرد</button><button class="btn danger" data-member-action="ban" data-id="'+m.id+'">حظر</button></div></td></tr>').join(''):'<tr><td colspan="4">لا توجد نتائج مطابقة في الأعضاء المحمّلين.</td></tr>'}
let memberSearchTimer=null;$('memberSearch').oninput=()=>{renderMembers();clearTimeout(memberSearchTimer);memberSearchTimer=setTimeout(()=>loadMembers(true,$('memberSearch').value.trim()),350)};$('refreshMembers').onclick=()=>loadMembers(true,$('memberSearch').value.trim());$('nextMembers').onclick=async()=>{if(!memberHasMore)return;memberPage++;await loadMembers(false)};
$('membersTable').onclick=async e=>{const b=e.target.closest('[data-member-action]');if(!b)return;const action=b.dataset.memberAction,id=b.dataset.id;if(action==='roles'){$('roleUserId').value=id;showPage('roles');return}const reason=prompt('اكتب سبب الإجراء:');if(!reason)return;const durationMs=action==='timeout'?Number(prompt('مدة التايم بالملي ثانية (3600000 = ساعة):','3600000')):undefined;if(action==='timeout'&&(!Number.isFinite(durationMs)||durationMs<60000||durationMs>2419200000))return toast('مدة التايم غير صحيحة');if(!confirm('تأكيد تنفيذ '+action+' على العضو '+id+'؟'))return;try{await api('/moderation',{method:'POST',body:JSON.stringify({targetId:id,action,reason,durationMs})});toast('تم تنفيذ الإجراء');if(action==='kick'||action==='ban')loadMembers(true)}catch(err){toast(err.message)}};

$('moderate').onclick=async()=>{const body={targetId:$('targetId').value.trim(),action:$('action').value,durationMs:Number($('duration').value),reason:$('reason').value.trim()};if(!body.targetId||!body.reason)return toast('اكتب ID العضو والسبب أولاً');if(!confirm('متأكد من تنفيذ الإجراء؟'))return;try{await api('/moderation',{method:'POST',body:JSON.stringify(body)});toast('تم تنفيذ الإجراء بنجاح');}catch(e){toast(e.message)}};
$('action').onchange=()=>{$('durationField').classList.toggle('hidden',$('action').value!=='timeout')};
async function role(action){const body={action,targetId:$('roleUserId').value.trim(),roleId:$('roleId').value};if(!body.targetId||!body.roleId)return toast('أدخل ID العضو وحدد الرتبة');try{await api('/role',{method:'POST',body:JSON.stringify(body)});toast(action==='add'?'تمت إضافة الرتبة':'تمت إزالة الرتبة')}catch(e){toast(e.message)}}
$('addRole').onclick=()=>role('add');$('removeRole').onclick=()=>role('remove');
$('saveLogs').onclick=async()=>{const channels={};document.querySelectorAll('[data-log]').forEach(el=>channels[el.dataset.log]=el.value||null);try{await api('/settings',{method:'POST',body:JSON.stringify({logging:{channels}})});$('logStatus').textContent='تم الحفظ بنجاح';toast('تم حفظ قنوات السجلات')}catch(e){toast(e.message)}};
async function loadRoles(){
 const d=await api('/roles'); metadata.roles=d.roles; $('roleId').innerHTML=d.roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+' · '+r.memberCount+'</option>').join('');
 $('rolesCount').textContent=d.roles.length+' رتبة';
 $('rolesList').innerHTML=d.roles.map(r=>'<div class="row" style="justify-content:space-between;padding:10px;border-bottom:1px solid var(--line)"><span><strong style="color:'+escapeHtml(r.color||'#eee')+'">●</strong> '+escapeHtml(r.name)+' <span class="muted">('+r.memberCount+' عضو)</span></span><button class="btn secondary" data-role-members="'+r.id+'">عرض الأعضاء</button></div>').join('')||'لا توجد رتب.';
}
$('refreshRoles').onclick=()=>loadRoles().catch(e=>toast(e.message));
$('rolesList').onclick=async e=>{const b=e.target.closest('[data-role-members]');if(!b)return;const roleId=b.dataset.roleMembers;b.disabled=true;$('roleMembers').textContent='جاري تحميل أعضاء الرتبة...';try{const d=await api('/roles/'+encodeURIComponent(roleId)+'/members');$('roleMembers').innerHTML='<strong>أعضاء رتبة '+escapeHtml(d.roleName)+' ('+d.members.length+')</strong><div style="max-height:360px;overflow:auto;margin-top:8px">'+(d.members.map(m=>'<div class="row" style="padding:7px;border-bottom:1px solid var(--line)"><img src="'+escapeHtml(m.avatar)+'" style="width:30px;height:30px;border-radius:50%" alt=""><span><strong>'+escapeHtml(m.displayName)+'</strong><div class="muted">'+escapeHtml(m.username||'')+' · '+escapeHtml(m.id)+'</div></span></div>').join('')||'<div class="muted" style="padding:10px">لا يوجد أعضاء بهذه الرتبة</div>')+'</div>'}catch(err){$('roleMembers').textContent='تعذر عرض الأعضاء: '+err.message;toast(err.message)}finally{b.disabled=false}};
let shortcutData=null;
async function loadShortcuts(){
 const d=await api('/shortcuts');shortcutData=d;
 const commandOptions=d.commands.map(x=>'<option value="'+escapeHtml(x.name)+'">'+escapeHtml(x.name)+' — '+escapeHtml(x.description)+'</option>').join('');
 $('shortcutCommand').innerHTML=commandOptions;
 $('shortcutBuiltin').innerHTML='<div style="display:grid;gap:10px">'+d.aliases.map(a=>'<div class="row" style="padding:10px;border-bottom:1px solid var(--line);justify-content:space-between"><div style="min-width:180px;flex:1"><strong><code>'+escapeHtml(a.alias)+'</code></strong><div class="muted">'+escapeHtml(a.description||'اختصار أمر')+'</div></div><select data-alias-target="'+escapeHtml(a.alias)+'" style="min-width:180px;background:#0e0c15;color:white;border:1px solid var(--line);padding:9px;border-radius:9px">'+d.commands.map(x=>'<option value="'+escapeHtml(x.name)+'" '+(x.name===a.target?'selected':'')+'>'+escapeHtml(x.name)+'</option>').join('')+'</select><button class="btn secondary" data-save-alias="'+escapeHtml(a.alias)+'">حفظ</button></div>').join('')+'</div>';
 $('shortcutCustomList').innerHTML=d.customShortcuts.length?d.customShortcuts.map(s=>'<div class="row" style="padding:10px;border-bottom:1px solid var(--line);justify-content:space-between"><div><strong><code>'+escapeHtml(s.alias)+'</code></strong><div class="muted">'+escapeHtml(s.description||'اختصار مخصص')+' · '+(s.action==='message'?'رسالة مخصصة':'أمر: '+escapeHtml(s.command||''))+'</div></div><div class="row"><button class="btn secondary" data-edit-shortcut="'+escapeHtml(s.alias)+'">تعديل</button><button class="btn danger" data-delete-shortcut="'+escapeHtml(s.alias)+'">حذف</button></div></div>').join(''):'لسه مفيش اختصارات مخصصة.';
}
$('shortcutAction').onchange=()=>{const isMessage=$('shortcutAction').value==='message';$('shortcutCommandFields').classList.toggle('hidden',isMessage);$('shortcutMessageFields').classList.toggle('hidden',!isMessage)};
$('shortcutBuiltin').onclick=async e=>{const b=e.target.closest('[data-save-alias]');if(!b)return;const alias=b.dataset.saveAlias;const target=$('shortcutBuiltin').querySelector('[data-alias-target="'+CSS.escape(alias)+'"]').value;const overrides={...(shortcutData.aliasOverrides||{}),[alias]:target};try{await api('/shortcuts',{method:'POST',body:JSON.stringify({aliasOverrides:overrides,customShortcuts:shortcutData.customMap||{}})});toast('تم تعديل الاختصار');await loadShortcuts()}catch(err){toast(err.message)}};
$('addShortcut').onclick=async()=>{const alias=$('shortcutAlias').value.trim().toLowerCase(),action=$('shortcutAction').value,description=$('shortcutDescription').value.trim();if(!/^[\p{L}\p{N}_-]{1,32}$/u.test(alias))return toast('اكتب اختصاراً من غير مسافات وبحد أقصى 32 حرفاً');const item={action,description,enabled:true};if(action==='command'){item.command=$('shortcutCommand').value;item.args=$('shortcutArgs').value.trim()?$('shortcutArgs').value.trim().split(/\s+/):[]}else{item.response=$('shortcutResponse').value.trim();if(!item.response)return toast('اكتب الرسالة التي سيرسلها البوت')}const map={...(shortcutData?.customMap||{}),[alias]:item};try{await api('/shortcuts',{method:'POST',body:JSON.stringify({aliasOverrides:shortcutData?.aliasOverrides||{},customShortcuts:map})});$('shortcutAlias').value='';$('shortcutAlias').disabled=false;$('shortcutDescription').value='';$('shortcutArgs').value='';$('shortcutResponse').value='';$('addShortcut').textContent='إضافة الاختصار';toast('تم حفظ الاختصار');await loadShortcuts()}catch(err){toast(err.message)}};
$('shortcutCustomList').onclick=async e=>{const edit=e.target.closest('[data-edit-shortcut]');if(edit){const alias=edit.dataset.editShortcut,item=shortcutData.customMap[alias];$('shortcutAlias').value=alias;$('shortcutAlias').disabled=true;$('shortcutDescription').value=item.description||'';$('shortcutAction').value=item.action;$('shortcutAction').onchange();if(item.action==='command'){$('shortcutCommand').value=item.command;$('shortcutArgs').value=(item.args||[]).join(' ')}else $('shortcutResponse').value=item.response||'';$('addShortcut').textContent='حفظ التعديل';window.scrollTo({top:document.body.scrollHeight,behavior:'smooth'});return}const b=e.target.closest('[data-delete-shortcut]');if(!b)return;const map={...(shortcutData?.customMap||{})};delete map[b.dataset.deleteShortcut];try{await api('/shortcuts',{method:'POST',body:JSON.stringify({aliasOverrides:shortcutData?.aliasOverrides||{},customShortcuts:map})});toast('تم حذف الاختصار');await loadShortcuts()}catch(err){toast(err.message)}};
async function loadBotProfile(){const d=await api('/bot-profile');$('botProfileCurrentName').textContent=d.username;$('botProfileName').value=d.username;$('botProfileAvatar').src=d.avatar||''}
$('botProfileImage').onchange=()=>{const file=$('botProfileImage').files?.[0];if(file){if(file.size>3*1024*1024){$('botProfileImage').value='';return toast('الصورة أكبر من 3MB')}const reader=new FileReader();reader.onload=()=>{$('botProfileAvatar').src=reader.result};reader.readAsDataURL(file)}};
$('saveBotProfile').onclick=async()=>{const username=$('botProfileName').value.trim(),file=$('botProfileImage').files?.[0];if(!username&&!file)return toast('غيّر الاسم أو اختار صورة أولاً');if(username.length>32)return toast('اسم البوت يجب ألا يزيد عن 32 حرفاً');if(file&&file.size>3*1024*1024)return toast('الصورة أكبر من 3MB');if(!confirm('تأكيد تغيير اسم أو صورة حساب البوت على Discord؟'))return;const btn=$('saveBotProfile');btn.disabled=true;try{let avatar=null;if(file)avatar=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('تعذر قراءة الصورة'));reader.readAsDataURL(file)});const d=await api('/bot-profile',{method:'POST',body:JSON.stringify({username,avatar})});$('botProfileCurrentName').textContent=d.username;$('botProfileName').value=d.username;$('botProfileAvatar').src=d.avatar||'';$('botProfileImage').value='';toast('تم تحديث اسم وصورة البوت بنجاح')}catch(e){toast(e.message)}finally{btn.disabled=false}};
async function sendBotMessage(){const channelId=$('messageChannel').value,content=$('messageContent').value;if(!channelId||!content.trim())return toast('اختار قناة واكتب الرسالة');if(!confirm('إرسال الرسالة إلى #'+$('messageChannel').selectedOptions[0].text+'؟'))return;try{await api('/messages',{method:'POST',body:JSON.stringify({channelId,content})});toast('تم إرسال الرسالة من البوت');$('messageContent').value='';$('messageLength').textContent='0 / 2000'}catch(e){toast(e.message)}}
$('sendMessage').onclick=sendBotMessage;$('messageContent').oninput=()=>$('messageLength').textContent=$('messageContent').value.length+' / 2000';

let customGameData={emojiQuestions:[],imageQuestions:[]};
async function loadCustomGameEditor(){
 customGameData=await api('/games/custom');
 $('customEmojiList').innerHTML=customGameData.emojiQuestions.length?customGameData.emojiQuestions.map(q=>'<div class="row" style="justify-content:space-between;padding:8px;border-bottom:1px solid var(--line)"><span><strong>'+escapeHtml(q.emojis)+'</strong><div class="muted">'+escapeHtml(q.film)+'</div></span><button class="btn danger" data-delete-emoji="'+escapeHtml(q.id)+'">حذف</button></div>').join(''):'لم تضف أفلاماً بالإيموجي بعد.';
 $('customImageList').innerHTML=customGameData.imageQuestions.length?customGameData.imageQuestions.map(q=>'<div class="row" style="justify-content:space-between;padding:8px;border-bottom:1px solid var(--line)"><span class="row"><img src="'+escapeHtml(q.imageUrl)+'" style="width:56px;height:42px;object-fit:cover;border-radius:8px" alt=""><strong>'+escapeHtml(q.title)+'</strong></span><button class="btn danger" data-delete-image="'+escapeHtml(q.id)+'">حذف</button></div>').join(''):'لم تضف صور أفلام أو مسلسلات بعد.';
}
async function saveCustomGameData(){await api('/games/custom',{method:'POST',body:JSON.stringify(customGameData)});await loadCustomGameEditor()}
$('addCustomEmoji').onclick=async()=>{
 const film=$('customEmojiFilm').value.trim(),emojis=$('customEmojiValue').value.trim();
 if(!film||!emojis)return toast('اكتب اسم الفيلم والإيموجيز');
 customGameData.emojiQuestions.push({id:'emoji-'+Date.now(),film,emojis});
 try{await saveCustomGameData();$('customEmojiFilm').value='';$('customEmojiValue').value='';toast('تمت إضافة لغز الإيموجي')}catch(e){toast(e.message)}
};
$('customEmojiList').onclick=async e=>{
 const b=e.target.closest('[data-delete-emoji]');if(!b)return;
 customGameData.emojiQuestions=customGameData.emojiQuestions.filter(q=>q.id!==b.dataset.deleteEmoji);
 try{await saveCustomGameData();toast('تم حذف اللغز')}catch(err){toast(err.message)}
};
$('addCustomImage').onclick=async()=>{
 const title=$('customImageTitle').value.trim(),file=$('customImageFile').files?.[0];
 if(!title||!file)return toast('اكتب اسم الفيلم أو المسلسل واختار الصورة');
 if(!/^image\/(png|jpeg|webp|gif)$/i.test(file.type))return toast('اختار صورة PNG أو JPG أو WEBP أو GIF');
 if(file.size>3.5*1024*1024)return toast('الصورة أكبر من 3.5MB');
 const btn=$('addCustomImage');btn.disabled=true;
 try{
  const dataUrl=await new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.onerror=()=>reject(new Error('تعذر قراءة الصورة'));reader.readAsDataURL(file)});
  const uploaded=await api('/games/custom/image/upload',{method:'POST',body:JSON.stringify({dataUrl,fileName:file.name})});
  customGameData.imageQuestions.push({id:'image-'+Date.now(),title,imageUrl:uploaded.imageUrl,assetMessageId:uploaded.assetMessageId});
  await saveCustomGameData();$('customImageTitle').value='';$('customImageFile').value='';toast('تم رفع الصورة وإضافة السؤال');
 }catch(e){toast(e.message)}finally{btn.disabled=false}
};
$('customImageList').onclick=async e=>{
 const b=e.target.closest('[data-delete-image]');if(!b)return;
 customGameData.imageQuestions=customGameData.imageQuestions.filter(q=>q.id!==b.dataset.deleteImage);
 try{await saveCustomGameData();toast('تم حذف سؤال الصورة')}catch(err){toast(err.message)}
};
$('startCustomEmojiGame').onclick=async()=>{
 const channelId=$('customGamesChannel').value;if(!channelId)return toast('اختار قناة اللعبة');
 try{await api('/games/custom/start-emoji',{method:'POST',body:JSON.stringify({channelId})});await loadGames();toast('بدأت لعبة خمن الفيلم بالإيموجي')}catch(e){toast(e.message)}
};
$('startCustomImageGame').onclick=async()=>{
 const channelId=$('customGamesChannel').value;if(!channelId)return toast('اختار قناة اللعبة');
 try{await api('/games/custom/start-image',{method:'POST',body:JSON.stringify({channelId})});await loadGames();toast('بدأت لعبة خمن الفيلم أو المسلسل بالصورة')}catch(e){toast(e.message)}
};
async function loadGames(){const d=await api('/games');const textChannels=metadata.channels.filter(x=>x.type===0||x.type===5).map(x=>'<option value="'+x.id+'"># '+escapeHtml(x.name)+'</option>').join('');$('saytaraGameChannel').innerHTML=textChannels;$('mindGamesChannel').innerHTML=textChannels;$('customGamesChannel').innerHTML=textChannels;$('gameCatalog').innerHTML=d.commands.map(g=>'<div class="card" style="margin:0"><strong>🎮 /'+escapeHtml(g.name)+'</strong><p style="margin:6px 0 0">'+escapeHtml(g.description||'أمر ترفيهي')+'</p><span class="muted">قسم '+escapeHtml(g.category||'Fun')+'</span></div>').join('')+'<div class="card" style="margin:0"><strong>🕵️ لعبة المافيا</strong><p style="margin:6px 0 0">لعبة جماعية بأدوار سرية ومراحل ليل ونهار.</p><span class="muted">إمكانية بدء وإلغاء اللعبة من اللوحة</span></div>';$('mafiaChannel').innerHTML=metadata.channels.filter(x=>x.type===0||x.type===5).map(x=>'<option value="'+x.id+'"># '+escapeHtml(x.name)+'</option>').join('');const m=d.mafia;$('mafiaStatus').textContent=m.active?'نشطة · '+(m.phase==='lobby'?'انتظار اللاعبين':m.phase==='night'?'مرحلة الليل':'مرحلة النهار')+' · '+m.playerCount+'/'+m.maxPlayers+' لاعب · القناة: '+(metadata.channels.find(x=>x.id===m.channelId)?.name||m.channelId):'لا توجد لعبة مافيا نشطة حالياً';$('cancelMafia').disabled=!m.active;const sg=d.saytara||{};$('editBattleStatus').textContent=sg.editBattle?.active?'نشط · '+(sg.editBattle.phase==='lobby'?'انتظار اللاعبين · '+(sg.editBattle.players||0)+' لاعب':sg.editBattle.phase==='submissions'?'استقبال المشاركات':'التصويت')+' · '+sg.editBattle.submissions+' مشاركة · '+sg.editBattle.theme:'لا يوجد تحدي إيديت نشط';$('mindGamesStatus').textContent=sg.mindGames?.active?'جولة أسئلة نشطة في القناة المحددة':'لا توجد جولة أسئلة نشطة';$('saytaraGameLeaderboard').innerHTML=sg.leaderboard?.length?sg.leaderboard.map((u,i)=>'<div style="padding:7px;border-bottom:1px solid var(--line)">'+(i+1)+'. <@'+u.userId+'> — '+u.points+' نقطة</div>').join(''):'لسه مفيش نقاط مسجلة.';await loadCustomGameEditor()}
$('startMafia').onclick=async()=>{const channelId=$('mafiaChannel').value;if(!channelId)return toast('اختار قناة نصية');if(!confirm('بدء لعبة المافيا في القناة المحددة؟'))return;try{await api('/games/mafia/start',{method:'POST',body:JSON.stringify({channelId})});await loadGames();toast('تم بدء لعبة المافيا')}catch(e){toast(e.message)}};
$('cancelMafia').onclick=async()=>{if(!confirm('متأكد من إلغاء لعبة المافيا الحالية؟'))return;try{await api('/games/mafia/cancel',{method:'POST',body:'{}'});await loadGames();toast('تم إلغاء اللعبة')}catch(e){toast(e.message)}};
$('startEditBattle').onclick=async()=>{const channelId=$('saytaraGameChannel').value;if(!channelId)return toast('اختار قناة التحدي');try{const d=await api('/games/editbattle/start',{method:'POST',body:JSON.stringify({channelId})});await loadGames();toast('بدأ تحدي الإيديت: '+d.theme)}catch(e){toast(e.message)}};
$('startMindGames').onclick=async()=>{const channelId=$('mindGamesChannel').value;if(!channelId)return toast('اختار قناة الأسئلة');try{await api('/games/mindgames/start',{method:'POST',body:JSON.stringify({channelId})});await loadGames();toast('تم تشغيل SAYTARA MIND GAMES')}catch(e){toast(e.message)}};
$('stopSaytaraGame').onclick=async()=>{if(!confirm('إيقاف لعبة SAYTARA النشطة؟'))return;try{await api('/games/saytara/stop',{method:'POST',body:'{}'});await loadGames();toast('تم إيقاف اللعبة')}catch(e){toast(e.message)}};


$('logout').onclick=async()=>{await fetch('/dashboard/logout',{method:'POST'});location.reload()};
async function loadFeatureMetadata(){
const opts='<option value="">بدون تحديد</option>'+metadata.channels.map(x=>'<option value="'+x.id+'">'+(x.type===2?'🔊 ':'# ')+escapeHtml(x.name)+'</option>').join('');
['levelChannel','countChannel'].forEach(id=>$(id).innerHTML=opts);
$('voiceChannel').innerHTML=metadata.channels.filter(x=>x.type===2||x.type===13).map(x=>'<option value="'+x.id+'">🔊 '+escapeHtml(x.name)+'</option>').join('');
$('rewardRole').innerHTML=metadata.roles.map(x=>'<option value="'+x.id+'">'+escapeHtml(x.name)+'</option>').join('');
}
async function loadLevels(){
const d=await api('/levels');const x=d.config;
$('levelEnabled').value=String(x.enabled!==false);$('levelCooldown').value=x.xpCooldown??20;
$('xpMin').value=x.xpPerMessage?.min??15;$('xpMax').value=x.xpPerMessage?.max??25;
$('xpMultiplier').value=x.xpMultiplier??1;$('levelChannel').value=x.levelUpChannel||'';
$('levelMessage').value=x.levelUpMessage||'{user} has leveled up to level {level}!';$('announceLevel').checked=x.announceLevelUp!==false;
renderRewards(x.roleRewards||{});$('levelLeaderboard').innerHTML=d.leaderboard.length?'<table class="table"><thead><tr><th>#</th><th>العضو</th><th>Level</th><th>XP</th></tr></thead><tbody>'+d.leaderboard.map((u,i)=>'<tr><td>'+(i+1)+'</td><td>'+escapeHtml(u.username)+'</td><td>'+u.level+'</td><td>'+u.totalXp.toLocaleString('en-US')+'</td></tr>').join('')+'</tbody></table>':'لا توجد بيانات مستويات بعد.';
}
function renderRewards(rewards){$('rewardList').innerHTML=Object.entries(rewards).sort((a,b)=>Number(a[0])-Number(b[0])).map(([lvl,rid])=>{const role=metadata.roles.find(x=>x.id===rid);return '<div class="row" style="justify-content:space-between;padding:7px;border-bottom:1px solid var(--line)"><span>Level '+escapeHtml(lvl)+' → '+escapeHtml(role?.name||rid)+'</span><button class="btn danger" data-remove-reward="'+escapeHtml(lvl)+'">حذف</button></div>'}).join('')||'لا توجد مكافآت محددة.'}
$('rewardList').onclick=async e=>{const b=e.target.closest('[data-remove-reward]');if(!b)return;const d=await api('/levels');const rewards={...(d.config.roleRewards||{})};delete rewards[b.dataset.removeReward];await saveLevelConfig({...d.config,roleRewards:rewards});await loadLevels();toast('تم حذف المكافأة')};
function saveLevelConfig(config){return api('/levels',{method:'POST',body:JSON.stringify(config)})}
$('saveLevels').onclick=async()=>{try{const d=await api('/levels');const config={...d.config,enabled:$('levelEnabled').value==='true',xpCooldown:Number($('levelCooldown').value),xpPerMessage:{min:Number($('xpMin').value),max:Number($('xpMax').value)},xpMultiplier:Number($('xpMultiplier').value),levelUpChannel:$('levelChannel').value||null,levelUpMessage:$('levelMessage').value,announceLevelUp:$('announceLevel').checked};await saveLevelConfig(config);$('levelStatus').textContent='تم الحفظ';toast('تم حفظ إعدادات اليفل')}catch(e){toast(e.message)}};
$('addReward').onclick=async()=>{const level=Number($('rewardLevel').value),role=$('rewardRole').value;if(!Number.isInteger(level)||level<1||level>1000||!role)return toast('حدد Level ورتبة صحيحة');try{const d=await api('/levels');const rewards={...(d.config.roleRewards||{}),[level]:role};await saveLevelConfig({...d.config,roleRewards:rewards});await loadLevels();toast('تم ربط الرتبة بالليفـل')}catch(e){toast(e.message)}};
$('refreshRewards').onclick=()=>loadLevels().catch(e=>toast(e.message));
$('applyLevel').onclick=async()=>{const userId=$('levelUserId').value.trim(),action=$('levelAction').value,amount=Number($('levelAmount').value);if(!/^\d{17,20}$/.test(userId)||!Number.isInteger(amount)||amount<0||amount>1000)return toast('راجع ID والقيمة');try{await api('/levels/user',{method:'POST',body:JSON.stringify({userId,action,amount})});toast('تم تحديث مستوى العضو')}catch(e){toast(e.message)}};
async function loadCounting(){const d=await api('/games/counting');$('countEnabled').value=String(d.config.enabled);$('countChannel').value=d.config.channelId||'';$('countSystem').value=d.config.system||'decimal';$('countStatus').textContent='الحالة: '+(d.config.enabled?'مفعّلة':'متوقفة')+' · الرقم التالي: '+d.expected+' · أفضل سلسلة: '+d.config.bestStreak+' · السلسلة الحالية: '+d.config.currentStreak}
$('saveCounting').onclick=async()=>{try{await api('/games/counting',{method:'POST',body:JSON.stringify({enabled:true,channelId:$('countChannel').value,system:$('countSystem').value})});await loadCounting();toast('تم تشغيل لعبة العدّ')}catch(e){toast(e.message)}};
$('disableCounting').onclick=async()=>{try{await api('/games/counting',{method:'POST',body:JSON.stringify({enabled:false})});await loadCounting();toast('تم إيقاف لعبة العدّ')}catch(e){toast(e.message)}};
$('resetCounting').onclick=async()=>{try{await api('/games/counting/reset',{method:'POST',body:'{}'});await loadCounting();toast('تمت إعادة ضبط اللعبة')}catch(e){toast(e.message)}};
async function loadVoice(){const d=await api('/voice');$('voiceStatus').textContent=d.connected?'البوت متصل في: '+d.channelName+' · وضع 24/7: '+(d.stay?'مفعّل':'متوقف'):'البوت غير متصل بأي روم صوتي.';if(d.channelId)$('voiceChannel').value=d.channelId}
$('joinVoice').onclick=async()=>{const channelId=$('voiceChannel').value;if(!channelId)return toast('اختار روم صوتي');try{await api('/voice',{method:'POST',body:JSON.stringify({action:'join',channelId,stay:true})});await loadVoice();toast('تم إدخال البوت للروم وتفعيل 24/7')}catch(e){toast(e.message)}};
$('leaveVoice').onclick=async()=>{try{await api('/voice',{method:'POST',body:JSON.stringify({action:'leave'})});await loadVoice();toast('تم إخراج البوت من الروم')}catch(e){toast(e.message)}};
$('refreshVoice').onclick=()=>loadVoice().catch(e=>toast(e.message));
async function loadCommandCatalog(){const d=await api('/commands');const categories=[...new Set(d.commands.map(c=>c.category||'Other'))].sort();$('commandCategory').innerHTML='<option value="">كل التصنيفات</option>'+categories.map(c=>'<option value="'+escapeHtml(c)+'">'+escapeHtml(c)+'</option>').join('');window.saytaraCommands=d.commands;renderCommandCatalog()}
function renderCommandCatalog(){const term=$('commandSearch').value.trim().toLowerCase(),cat=$('commandCategory').value;const items=(window.saytaraCommands||[]).filter(c=>(!cat||(c.category||'Other')===cat)&&[c.name,c.description,c.category].join(' ').toLowerCase().includes(term));$('commandCatalogCount').textContent='عدد الأوامر: '+items.length+' / '+(window.saytaraCommands||[]).length;$('commandCatalog').innerHTML=items.map(c=>'<div class="card" style="margin:0"><div class="row" style="justify-content:space-between"><strong>/'+escapeHtml(c.name)+'</strong><span class="muted">'+escapeHtml(c.category||'Other')+'</span></div><p style="margin:8px 0">'+escapeHtml(c.description||'بدون وصف')+'</p>'+(c.options?.length?'<div class="muted">الخيارات: '+c.options.map(o=>escapeHtml(o.name)+(o.required?' *':'')).join('، ')+'</div>':'<div class="muted">لا يحتاج خيارات إضافية</div>')+'</div>').join('')||'<div class="notice">لا توجد أوامر مطابقة.</div>'}
$('commandSearch').oninput=renderCommandCatalog;$('commandCategory').onchange=renderCommandCatalog;
async function loadServerSettings(){const d=await api('/server-settings');const channels=metadata.channels.filter(c=>c.type===0||c.type===5);const channelOpts='<option value="">بدون تحديد</option>'+channels.map(c=>'<option value="'+c.id+'"># '+escapeHtml(c.name)+'</option>').join('');const roleOpts='<option value="">بدون رتبة</option>'+metadata.roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join('');['welcomeChannel','birthdayChannel','boostChannel'].forEach(id=>$(id).innerHTML=channelOpts);['autoRole','birthdayRole'].forEach(id=>$(id).innerHTML=roleOpts);$('welcomeChannel').value=d.config.welcomeChannel||'';$('autoRole').value=d.config.autoRole||'';$('birthdayChannel').value=d.config.birthdayChannelId||'';$('birthdayRole').value=d.config.birthdayRoleId||'';$('welcomeMessage').value=d.config.welcomeMessage||'Welcome {user} to {server}!';$('boostChannel').value=d.config.boostChannelId||'';$('boostMessage').value=d.config.boostMessage||'شكراً {user} على دعمك لسيرفر {server}! ❤️\nدعمك بيفرق معانا وبيساعد مجتمعنا يكبر ويقدم الأفضل. نورت عيلة SAYTARA! 🚀'}
$('saveServerSettings').onclick=async()=>{const body={welcomeChannel:$('welcomeChannel').value||null,autoRole:$('autoRole').value||null,birthdayChannelId:$('birthdayChannel').value||null,birthdayRoleId:$('birthdayRole').value||null,welcomeMessage:$('welcomeMessage').value.trim(),boostChannelId:$('boostChannel').value||null,boostMessage:$('boostMessage').value.trim()};try{await api('/server-settings',{method:'POST',body:JSON.stringify(body)});$('serverSettingsStatus').textContent='تم الحفظ';toast('تم حفظ إعدادات السيرفر')}catch(e){toast(e.message)}};

$('saveBoostSettings').onclick=async()=>{
 const body={boostChannelId:$('boostChannel').value||null,boostMessage:$('boostMessage').value.trim()};
 try{await api('/server-settings',{method:'POST',body:JSON.stringify(body)});$('boostSettingsStatus').textContent='تم الحفظ';toast('تم حفظ إعدادات إشعارات الـ Boost')}catch(e){toast(e.message)}
};
function renderJtcPreview(){
 const title=$('jtcPanelTitle').value||'🎧 SAYTARA | Temporary Voice';
 const description=$('jtcPanelDescription').value||'أهلاً بيك في رومك الخاص! استخدم الأزرار بالأسفل للتحكم في الروم.';
 const footer=$('jtcPanelFooter').value||'SAYTARA Voice System';
 const color=$('jtcPanelColor').value||'#8B5CF6';
 $('jtcPreviewTitle').textContent=title;
 $('jtcPreviewDescription').textContent=description;
 $('jtcPreviewFooter').textContent=footer;
 $('jtcPreviewTitle').style.color=color;
 $('jtcPreviewCard').style.borderRightColor=color;
 const image=$('jtcPanelImage').value.trim();
 $('jtcPreviewImage').style.display=image?'block':'none';
 $('jtcPreviewImage').src=image;
 $('jtcPreviewImage').onerror=()=>{$('jtcPreviewImage').style.display='none'};
}
async function loadJtc(){
 const d=await api('/jointocreate');
 $('jtcEnabled').value=String(Boolean(d.config.enabled));
 $('jtcLimit').value=d.config.userLimit??0;
 $('jtcBitrate').value=Math.round((d.config.bitrate||64000)/1000);
 $('jtcTemplate').value=d.config.channelNameTemplate||'{username}\\'s Room';
 const voice=metadata.channels.filter(c=>c.type===2||c.type===13);
 $('jtcTriggers').innerHTML=voice.map(c=>'<option value="'+c.id+'">🔊 '+escapeHtml(c.name)+'</option>').join('');
 [...(d.config.triggerChannels||[])].forEach(id=>{const option=[...$('jtcTriggers').options].find(o=>o.value===id);if(option)option.selected=true});
 const panel=d.config.welcomePanel||{};
 $('jtcPanelTitle').value=panel.title||'🎧 SAYTARA | Temporary Voice';
 $('jtcPanelDescription').value=panel.description||'أهلاً بيك في رومك الخاص! استخدم الأزرار بالأسفل للتحكم في الروم.';
 $('jtcPanelFooter').value=panel.footer||'SAYTARA Voice System';
 $('jtcPanelColor').value=panel.color||'#8B5CF6';
 $('jtcPanelImage').value=panel.imageUrl||'';
 renderJtcPreview();
}
['jtcPanelTitle','jtcPanelDescription','jtcPanelFooter','jtcPanelColor','jtcPanelImage'].forEach(id=>$(id).addEventListener('input',renderJtcPreview));
$('saveJtc').onclick=async()=>{
 const body={enabled:$('jtcEnabled').value==='true',userLimit:Number($('jtcLimit').value),bitrate:Number($('jtcBitrate').value)*1000,channelNameTemplate:$('jtcTemplate').value.trim(),triggerChannels:[...$('jtcTriggers').selectedOptions].map(o=>o.value)};
 if(!Number.isInteger(body.userLimit)||body.userLimit<0||body.userLimit>99||!Number.isInteger(body.bitrate)||body.bitrate<8000||body.bitrate>384000||!body.channelNameTemplate||body.channelNameTemplate.length>90)return toast('راجع الحد والـBitrate وقالب الاسم');
 try{await api('/jointocreate',{method:'POST',body:JSON.stringify(body)});$('jtcStatus').textContent='تم الحفظ';toast('تم حفظ إعدادات Join to Create')}catch(e){toast(e.message)}
};
$('saveJtcPanel').onclick=async()=>{
 const welcomePanel={title:$('jtcPanelTitle').value.trim(),description:$('jtcPanelDescription').value.trim(),footer:$('jtcPanelFooter').value.trim(),color:$('jtcPanelColor').value,imageUrl:$('jtcPanelImage').value.trim()};
 try{await api('/jointocreate',{method:'POST',body:JSON.stringify({welcomePanel})});$('jtcPanelStatus').textContent='تم الحفظ';toast('تم حفظ رسالة التحكم، وستظهر في الرومات الجديدة')}catch(e){toast(e.message)}
};
async function loadCounters(){const d=await api('/counters');$('counterList').innerHTML=d.counters.length?d.counters.map(x=>'<div class="row" style="justify-content:space-between;padding:10px;border-bottom:1px solid var(--line)"><div><strong>'+escapeHtml(x.label||x.type)+'</strong><div class="muted">'+escapeHtml(x.channelName||x.channelId)+' · '+escapeHtml(x.channelId)+'</div></div><button class="btn danger" data-delete-counter="'+escapeHtml(x.id)+'">حذف</button></div>').join(''):'لا توجد عدادات مضافة.'}
$('addCounter').onclick=async()=>{const channelId=$('counterChannel').value,type=$('counterType').value;if(!channelId)return toast('اختار قناة صوتية');try{await api('/counters',{method:'POST',body:JSON.stringify({action:'add',channelId,type})});await loadCounters();toast('تمت إضافة العداد')}catch(e){toast(e.message)}};$('refreshCounters').onclick=()=>loadCounters().catch(e=>toast(e.message));$('counterList').onclick=async e=>{const b=e.target.closest('[data-delete-counter]');if(!b)return;try{await api('/counters',{method:'POST',body:JSON.stringify({action:'remove',id:b.dataset.deleteCounter})});await loadCounters();toast('تم حذف العداد')}catch(err){toast(err.message)}};
const oldLoad=load;
load=async function(){await oldLoad();if(!$('app').classList.contains('hidden')){try{await loadFeatureMetadata();$('messageChannel').innerHTML=metadata.channels.filter(x=>x.type===0||x.type===5).map(x=>'<option value="'+x.id+'"># '+escapeHtml(x.name)+'</option>').join('');$('mafiaChannel').innerHTML=metadata.channels.filter(x=>x.type===0||x.type===5).map(x=>'<option value="'+x.id+'"># '+escapeHtml(x.name)+'</option>').join('');$('counterChannel').innerHTML=metadata.channels.filter(c=>c.type===2||c.type===13).map(c=>'<option value="'+c.id+'">🔊 '+escapeHtml(c.name)+'</option>').join('');await Promise.all([loadLevels(),loadCounting(),loadVoice(),loadRoles(),loadGames(),loadServerSettings(),loadJtc(),loadCounters()])}catch(e){toast(e.message)}}};

load();
</script></body></html>`;
}

export function mountDashboard(app, client) {
  const guildId = process.env.DASHBOARD_GUILD_ID || process.env.GUILD_ID;
  client.once('ready', () => {
    setTimeout(async () => {
    try {
      const saved = await getGuildConfig(client, guildId);
      if (!saved.musicVoice?.enabled || !saved.musicVoice?.channelId || !client.riffy) return;
      const guild = await client.guilds.fetch(guildId);
      const channel = await guild.channels.fetch(saved.musicVoice.channelId).catch(() => null);
      if (!channel?.isVoiceBased() || !channel.joinable) return;
      const me = guild.members.me;
      const textChannel = guild.systemChannel || guild.channels.cache.find(ch => ch.isTextBased() && ch.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages));
      if (!textChannel) return;
      const music = getGuildMusicData(guildId);
      music.twentyFourSeven = true;
      client.riffy.createConnection({ guildId, voiceChannel: channel.id, textChannel: textChannel.id, deaf: true });
    } catch (error) {
      console.error('[SAYTARA dashboard] Failed to restore 24/7 voice connection:', error?.message || error);
    }
    }, 1500);
  });
  app.get('/dashboard', (req, res) => { res.set('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate'); res.set('Pragma', 'no-cache'); res.set('Expires', '0'); res.type('html').send(dashboardPage()); });
  app.get('/dashboard/login', (req, res) => {
    const { clientId, clientSecret, redirectUri } = oauthConfig(req);
    if (!clientId || !clientSecret || !secret()) return res.redirect('/dashboard?setup=required');
    const state = randomBytes(24).toString('hex');
    setCookie(res, STATE_COOKIE, signedValue(state), 600, 'None');
    const url = new URL('https://discord.com/oauth2/authorize');
    url.searchParams.set('client_id', clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('scope', 'identify guilds');
    url.searchParams.set('state', state);
    res.redirect(url.toString());
  });

  app.get('/dashboard/oauth/callback', async (req, res) => {
    try {
      const expectedState = readSignedValue(cookies(req)[STATE_COOKIE]);
      clearCookie(res, STATE_COOKIE);
      if (!expectedState || !safeEqual(expectedState, req.query.state)) return res.status(400).send('OAuth state check failed. Return to the dashboard and try again.');
      const { clientId, clientSecret, redirectUri } = oauthConfig(req);
      if (!clientId || !clientSecret || !secret()) return res.status(503).send('Dashboard OAuth is not configured.');
      const tokenResponse = await fetch('https://discord.com/api/v10/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ client_id: clientId, client_secret: clientSecret, grant_type: 'authorization_code', code: String(req.query.code || ''), redirect_uri: redirectUri }),
      });
      const tokenData = await tokenResponse.json();
      if (!tokenResponse.ok) throw new Error('Discord OAuth token exchange failed');
      const headers = { Authorization: 'Bearer ' + tokenData.access_token };
      const [userResponse, guildsResponse] = await Promise.all([
        fetch('https://discord.com/api/v10/users/@me', { headers }),
        fetch('https://discord.com/api/v10/users/@me/guilds', { headers }),
      ]);
      if (!userResponse.ok || !guildsResponse.ok) throw new Error('Could not verify Discord account');
      const user = await userResponse.json();
      const guilds = await guildsResponse.json();
      const targetGuild = guilds.find((g) => g.id === guildId);
      const permissions = BigInt(targetGuild?.permissions || '0');
      const allowed = targetGuild && (targetGuild.owner === true ||
        (permissions & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator ||
        (permissions & PermissionFlagsBits.ManageGuild) === PermissionFlagsBits.ManageGuild ||
        (process.env.OWNER_IDS || '').split(',').map((id) => id.trim()).includes(user.id));
      if (!allowed) return res.status(403).send('حسابك لا يملك صلاحية إدارة سيرفر SAYTARA.');
      const avatar = user.avatar ? 'https://cdn.discordapp.com/avatars/' + user.id + '/' + user.avatar + '.png?size=128' : null;
      const session = { user: { id: user.id, username: user.global_name || user.username, avatar }, expiresAt: Date.now() + SESSION_TTL * 1000 };
      setCookie(res, COOKIE, signedValue(JSON.stringify(session)), SESSION_TTL, 'None');
      res.redirect('/dashboard');
    } catch (error) {
      res.status(500).send('تعذر تسجيل الدخول. ارجع للوحة وحاول مرة أخرى.');
    }
  });

  app.use('/dashboard/api', (req, res, next) => {
    if (req.method !== 'GET') {
      const origin = req.get('origin');
      if (origin && origin !== req.protocol + '://' + req.get('host')) return res.status(403).json({ error: 'Invalid request origin' });
    }
    const session = getSession(req);
    if (!session) return res.status(401).json({ error: 'سجّل الدخول باستخدام Discord أولاً' });
    req.dashboardUser = session.user;
    next();
  });
  app.use('/dashboard/api', (awaitExpressJson()));
  app.get('/dashboard/api/session', (req, res) => res.json({ authenticated: true, user: req.dashboardUser }));
  app.get('/dashboard/api/overview', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const config = await getGuildConfig(client, guildId);
      const db = client.db?.getStatus?.() || {};
      res.json({ guild: { id: guild.id, name: guild.name, memberCount: guild.memberCount }, bot: { ready: client.isReady(), commandCount: client.commands?.size || 0, uptime: process.uptime(), database: db.connectionType || 'unknown' }, settings: { logging: config.logging || {} } });
    } catch { res.status(500).json({ error: 'تعذر تحميل بيانات السيرفر' }); }
  });
  app.get('/dashboard/api/members', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 100));
      const search = String(req.query.search || '').trim().slice(0, 80);
      const after = /^\d{17,20}$/.test(String(req.query.after || '')) ? String(req.query.after) : undefined;
      const fetched = search
        ? await guild.members.fetch({ query: search, limit: Math.min(limit, 100) })
        : await guild.members.fetch({ limit, ...(after ? { after } : {}) });
      const members = [...fetched.values()].sort((a,b)=>a.id.localeCompare(b.id)).map(m => ({
        id:m.id, username:m.user.username, displayName:m.displayName, bot:m.user.bot,
        avatar:m.user.displayAvatarURL({size:64}), joinedAt:m.joinedAt?.toISOString() || null,
        roles:m.roles.cache.filter(r=>r.id!==guild.id).map(r=>({id:r.id,name:r.name}))
      }));
      const lastId = members.at(-1)?.id || after || null;
      res.json({members, nextAfter:lastId, hasMore:!search && members.length===limit});
    } catch (error) { res.status(500).json({error:error.message || 'تعذر تحميل الأعضاء'}); }
  });
  app.get('/dashboard/api/roles', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      await guild.roles.fetch();
      const members = await getAllGuildMembers(guild);
      const roles = guild.roles.cache.filter(r => r.id !== guild.id).map(role => ({
        id: role.id, name: role.name, color: role.hexColor, position: role.position,
        managed: role.managed, memberCount: members.filter(member => member.roles.cache.has(role.id)).length,
      })).sort((a,b) => b.position-a.position);
      res.json({ roles, memberCount: members.length });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل الرتب والأعضاء' }); }
  });
  app.get('/dashboard/api/bot-profile', async (req, res) => {
    try { if (!client.user) return res.status(503).json({ error: 'البوت لم يتصل بديسكورد بعد' }); res.json({ username: client.user.username, avatar: client.user.displayAvatarURL({ size: 256, extension: 'png' }) }); }
    catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل بيانات البوت' }); }
  });
  app.post('/dashboard/api/bot-profile', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      if (!client.user) return res.status(503).json({ error: 'البوت لم يتصل بديسكورد بعد' });
      const username = String(req.body?.username || '').trim();
      const avatar = req.body?.avatar;
      if (!username && !avatar) return res.status(400).json({ error: 'اكتب اسماً جديداً أو اختر صورة' });
      if (username && (username.length < 2 || username.length > 32)) return res.status(400).json({ error: 'اسم البوت يجب أن يكون بين 2 و32 حرفاً' });
      if (avatar) {
        if (typeof avatar !== 'string' || avatar.length > 4_300_000) return res.status(400).json({ error: 'حجم الصورة كبير جداً؛ الحد الأقصى 3MB' });
        const match = avatar.match(/^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/);
        if (!match) return res.status(400).json({ error: 'صيغة الصورة غير مدعومة؛ استخدم PNG أو JPG أو WEBP أو GIF' });
        const buffer = Buffer.from(match[2], 'base64');
        if (!buffer.length || buffer.length > 3 * 1024 * 1024) return res.status(400).json({ error: 'حجم الصورة يجب ألا يزيد عن 3MB' });
        await client.user.setAvatar(buffer);
      }
      if (username && username !== client.user.username) await client.user.setUsername(username);
      res.json({ ok: true, username: client.user.username, avatar: client.user.displayAvatarURL({ size: 256, extension: 'png' }) });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر تحديث بيانات البوت؛ قد تكون Discord فرضت مهلة لتغيير الاسم أو الصورة' }); }
  });
  app.get('/dashboard/api/roles/:roleId/members', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const role = await guild.roles.fetch(req.params.roleId).catch(() => null);
      if (!role || role.id === guild.id) return res.status(404).json({ error: 'الرتبة غير موجودة' });
      const members = await getAllGuildMembers(guild);
      const matching = members.filter(member => member.roles.cache.has(role.id)).map(member => ({
        id: member.id, username: member.user.username, displayName: member.displayName,
        avatar: member.user.displayAvatarURL({ size: 64 }),
      })).sort((a,b) => a.displayName.localeCompare(b.displayName));
      res.json({ roleName: role.name, members: matching });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل أعضاء الرتبة' }); }
  });
  app.get('/dashboard/api/shortcuts', async (req, res) => {
    try {
      const config = await getGuildConfig(client, guildId);
      const commands = [...client.commands.values()].map(cmd => ({ name: cmd.data.name, description: cmd.data.description || cmd.data.name })).sort((a,b)=>a.name.localeCompare(b.name));
      const commandNames = new Set(commands.map(x=>x.name));
      const overrides = config.commandAliasOverrides || {};
      const aliases = Object.entries(commandAliases).map(([alias, defaultTarget]) => {
        const target = commandNames.has(overrides[alias]) ? overrides[alias] : defaultTarget;
        const command = commands.find(x=>x.name===target);
        return { alias, target: command ? command.name : defaultTarget, description: command?.description || 'اختصار أمر' };
      }).sort((a,b)=>a.alias.localeCompare(b.alias));
      const customMap = config.customShortcuts || {};
      const customShortcuts = Object.entries(customMap).map(([alias,item])=>({ alias, ...item }));
      res.json({ commands, aliases, aliasOverrides: overrides, customMap, customShortcuts });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل الاختصارات' }); }
  });
  app.post('/dashboard/api/shortcuts', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const commands = new Set([...client.commands.keys()]);
      const aliases = req.body?.aliasOverrides;
      const custom = req.body?.customShortcuts;
      if (!aliases || typeof aliases !== 'object' || Array.isArray(aliases) || !custom || typeof custom !== 'object' || Array.isArray(custom)) return res.status(400).json({ error: 'بيانات الاختصارات غير صحيحة' });
      const cleanAliases = {};
      for (const [alias,target] of Object.entries(aliases)) {
        if (!Object.prototype.hasOwnProperty.call(commandAliases, alias)) continue;
        if (typeof target !== 'string' || !commands.has(target)) return res.status(400).json({ error: 'الأمر المحدد للاختصار غير موجود: '+alias });
        if (target !== commandAliases[alias]) cleanAliases[alias] = target;
      }
      const cleanCustom = {};
      for (const [alias,item] of Object.entries(custom)) {
        if (!/^[\p{L}\p{N}_-]{1,32}$/u.test(alias) || Object.prototype.hasOwnProperty.call(commandAliases,alias)) return res.status(400).json({ error: 'اسم اختصار غير صالح أو مستخدم بالفعل: '+alias });
        if (!item || typeof item !== 'object' || !['command','message'].includes(item.action)) return res.status(400).json({ error: 'نوع الاختصار غير صالح: '+alias });
        const description = String(item.description || '').slice(0,100);
        if (item.action === 'command') {
          if (!commands.has(item.command)) return res.status(400).json({ error: 'الأمر غير موجود: '+alias });
          const args = Array.isArray(item.args) ? item.args.slice(0,12).map(x=>String(x).slice(0,100)) : [];
          cleanCustom[alias] = { action:'command', command:item.command, args, description, enabled:true };
        } else {
          const response = String(item.response || '').trim();
          if (!response || response.length > 2000) return res.status(400).json({ error: 'رسالة الاختصار مطلوبة وبحد أقصى 2000 حرف: '+alias });
          cleanCustom[alias] = { action:'message', response, description, enabled:true };
        }
      }
      await updateGuildConfig(client, guildId, { commandAliasOverrides: cleanAliases, customShortcuts: cleanCustom });
      res.json({ ok:true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر حفظ الاختصارات' }); }
  });
  app.get('/dashboard/api/metadata', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      await guild.channels.fetch();
      await guild.roles.fetch();
      res.json({
        channels: guild.channels.cache.filter(c => c.guild && (c.isTextBased() || c.isVoiceBased())).map(c => ({ id: c.id, name: c.name, type: c.type })).sort((a,b)=>a.name.localeCompare(b.name)),
        roles: guild.roles.cache.filter(r => r.id !== guild.id && !r.managed).map(r => ({ id: r.id, name: r.name, position: r.position })).sort((a,b)=>b.position-a.position),
      });
    } catch { res.status(500).json({ error: 'تعذر تحميل القنوات والرتب' }); }
  });
  app.post('/dashboard/api/messages', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server لإرسال رسائل من البوت' });
      const { channelId, content } = req.body || {};
      if (typeof content !== 'string' || !content.trim() || content.length > 2000) return res.status(400).json({ error: 'الرسالة مطلوبة وبحد أقصى 2000 حرف' });
      const channel = await guild.channels.fetch(String(channelId || '')).catch(() => null);
      if (!channel?.isTextBased() || !channel.guild || channel.guild.id !== guildId || typeof channel.send !== 'function') return res.status(400).json({ error: 'اختار قناة نصية صحيحة من نفس السيرفر' });
      const me = guild.members.me;
      const perms = channel.permissionsFor(me);
      if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms?.has(PermissionFlagsBits.SendMessages)) return res.status(403).json({ error: 'البوت لا يملك صلاحية مشاهدة القناة وإرسال الرسائل فيها' });
      const sent = await channel.send({ content: content.trim(), allowedMentions: { parse: [], repliedUser: false } });
      res.json({ ok: true, messageId: sent.id, channelId: channel.id });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر إرسال الرسالة' }); }
  });
  app.post('/dashboard/api/moderation', async (req, res) => {
    try {
      const { action, targetId, reason, durationMs } = req.body || {};
      if (!/^\d{17,20}$/.test(String(targetId || '')) || !reason || String(reason).length > 450) return res.status(400).json({ error: 'تأكد من ID العضو والسبب' });
      const guild = await client.guilds.fetch(guildId);
      const moderator = await guild.members.fetch(req.dashboardUser.id);
      const target = await guild.members.fetch(String(targetId)).catch(() => null);
      const user = action === 'ban' ? await client.users.fetch(String(targetId)) : target?.user;
      if (action === 'ban' && !moderator.permissions.has(PermissionFlagsBits.BanMembers)) return res.status(403).json({ error: 'تحتاج صلاحية Ban Members' });
      if (action === 'kick' && !moderator.permissions.has(PermissionFlagsBits.KickMembers)) return res.status(403).json({ error: 'تحتاج صلاحية Kick Members' });
      if ((action === 'timeout' || action === 'untimeout') && !moderator.permissions.has(PermissionFlagsBits.ModerateMembers)) return res.status(403).json({ error: 'تحتاج صلاحية Moderate Members' });
      if (action === 'ban') await ModerationService.banUser({ guild, user, moderator, reason });
      else if (action === 'kick' && target) await ModerationService.kickUser({ guild, member: target, moderator, reason });
      else if (action === 'timeout' && target) {
        const ms = Number(durationMs);
        if (!Number.isFinite(ms) || ms < 60000 || ms > 28 * 24 * 60 * 60 * 1000) return res.status(400).json({ error: 'مدة التايم لازم تكون بين دقيقة و28 يوم' });
        await ModerationService.timeoutUser({ guild, member: target, moderator, durationMs: ms, reason });
      } else if (action === 'untimeout' && target) await ModerationService.removeTimeoutUser({ guild, member: target, moderator, reason });
      else return res.status(400).json({ error: 'نوع الإجراء غير صالح أو العضو غير موجود' });
      res.json({ ok: true });
    } catch (error) {
      res.status(400).json({ error: error.userMessage || error.message || 'فشل تنفيذ الإجراء' });
    }
  });
  app.post('/dashboard/api/role', async (req, res) => {
    try {
      const { action, targetId, roleId } = req.body || {};
      if (!/^\d{17,20}$/.test(String(targetId || '')) || !/^\d{17,20}$/.test(String(roleId || ''))) return res.status(400).json({ error: 'ID غير صحيح' });
      const guild = await client.guilds.fetch(guildId);
      const [actor, member, role] = await Promise.all([guild.members.fetch(req.dashboardUser.id), guild.members.fetch(targetId), guild.roles.fetch(roleId)]);
      if (!actor.permissions.has(PermissionFlagsBits.ManageRoles)) return res.status(403).json({ error: 'تحتاج صلاحية Manage Roles' });
      if (!role || role.managed || !role.editable) return res.status(400).json({ error: 'البوت لا يستطيع تعديل هذه الرتبة' });
      if (actor.id !== guild.ownerId && actor.roles.highest.position <= role.position) return res.status(403).json({ error: 'رتبتك أقل من أو تساوي الرتبة المطلوبة' });
      if (actor.id !== guild.ownerId && actor.roles.highest.position <= member.roles.highest.position) return res.status(403).json({ error: 'لا يمكنك تعديل رتب عضو رتبته أعلى منك أو مساوية لك' });
      if (action === 'add') await member.roles.add(role, 'SAYTARA CONTROL by ' + req.dashboardUser.id);
      else if (action === 'remove') await member.roles.remove(role, 'SAYTARA CONTROL by ' + req.dashboardUser.id);
      else return res.status(400).json({ error: 'إجراء غير صالح' });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'فشل تعديل الرتبة' }); }
  });
  app.get('/dashboard/api/levels', async (req, res) => {
    try {
      const config = await getLevelingConfig(client, guildId);
      const leaderboard = await getLeaderboard(client, guildId, 20);
      res.json({ config, leaderboard });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل اليفل' }); }
  });
  app.post('/dashboard/api/levels', async (req, res) => {
    try {
      const actor = await (await client.guilds.fetch(guildId)).members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== actor.guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const current = await getLevelingConfig(client, guildId);
      const body = req.body || {};
      const min = Number(body.xpPerMessage?.min), max = Number(body.xpPerMessage?.max), cooldown = Number(body.xpCooldown), multiplier = Number(body.xpMultiplier);
      if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1 || max < min || max > 1000 || !Number.isFinite(cooldown) || cooldown < 0 || cooldown > 3600 || !Number.isFinite(multiplier) || multiplier < 0.1 || multiplier > 10) return res.status(400).json({ error: 'راجع قيم XP والوقت والمضاعف' });
      const roleRewards = body.roleRewards && typeof body.roleRewards === 'object' && !Array.isArray(body.roleRewards) ? body.roleRewards : current.roleRewards || {};
      const guild = await client.guilds.fetch(guildId);
      for (const [level, roleId] of Object.entries(roleRewards)) {
        if (!/^\d+$/.test(level) || Number(level) < 1 || Number(level) > 1000) return res.status(400).json({ error: 'رقم Level غير صالح في مكافآت الرتب' });
        const role = await guild.roles.fetch(String(roleId)).catch(() => null);
        if (!role || role.managed || !role.editable) return res.status(400).json({ error: 'إحدى رتب المكافآت غير صالحة أو البوت لا يستطيع إدارتها' });
      }
      const next = { ...current, enabled: body.enabled !== false, xpPerMessage: { min, max }, xpCooldown: cooldown, xpMultiplier: multiplier, levelUpChannel: body.levelUpChannel || null, levelUpMessage: String(body.levelUpMessage || current.levelUpMessage).slice(0,1800), announceLevelUp: body.announceLevelUp !== false, roleRewards };
      if (next.levelUpChannel) {
        const ch = await guild.channels.fetch(next.levelUpChannel).catch(() => null);
        if (!ch?.isTextBased()) return res.status(400).json({ error: 'قناة إعلان اليفل غير صالحة' });
      }
      await saveLevelingConfig(client, guildId, next);
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر حفظ إعدادات اليفل' }); }
  });
  app.post('/dashboard/api/levels/user', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const { userId, action, amount } = req.body || {};
      if (!/^\d{17,20}$/.test(String(userId || '')) || !Number.isInteger(amount) || amount < 0 || amount > 1000) return res.status(400).json({ error: 'بيانات العضو أو المستوى غير صحيحة' });
      await guild.members.fetch(userId);
      if (action === 'set') await setUserLevel(client, guildId, userId, amount);
      else if (action === 'add' && amount > 0) await addLevels(client, guildId, userId, amount);
      else if (action === 'remove' && amount > 0) await removeLevels(client, guildId, userId, amount);
      else return res.status(400).json({ error: 'الإجراء أو القيمة غير صالحة' });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر تعديل مستوى العضو' }); }
  });

  app.get('/dashboard/api/games/custom', async (req,res) => {
    try { res.json(await getCustomGameContent(client,guildId)); }
    catch(error){ res.status(500).json({error:error.message||'تعذر تحميل أسئلة الألعاب'}); }
  });
  app.post('/dashboard/api/games/custom', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const previous=await getCustomGameContent(client,guildId);
      const saved=await saveCustomGameContent(client,guildId,req.body||{});
      const removed=previous.imageQuestions.filter(old=>old.assetMessageId&&!saved.imageQuestions.some(item=>item.id===old.id));
      if(removed.length){
        const channels=await guild.channels.fetch();
        const assets=channels.find(ch=>ch.type===0&&ch.name==='saytara-game-assets');
        if(assets)for(const item of removed){const message=await assets.messages.fetch(item.assetMessageId).catch(()=>null);if(message)await message.delete().catch(()=>{});}
      }
      res.json({ok:true,...saved});
    } catch(error){res.status(400).json({error:error.message||'تعذر حفظ أسئلة الألعاب'});}
  });
  app.post('/dashboard/api/games/custom/image/upload', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const dataUrl=String(req.body?.dataUrl||'');
      const match=dataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=]+)$/i);
      if(!match)return res.status(400).json({error:'اختار صورة PNG أو JPG أو WEBP أو GIF صحيحة'});
      const buffer=Buffer.from(match[2],'base64');
      if(!buffer.length||buffer.length>3.5*1024*1024)return res.status(400).json({error:'حجم الصورة يجب ألا يتجاوز 3.5MB'});
      if(!guild.members.me?.permissions.has(PermissionFlagsBits.ManageChannels))return res.status(403).json({error:'البوت يحتاج صلاحية Manage Channels لإنشاء قناة تخزين الصور الخاصة'});
      let assets=await guild.channels.fetch();
      let assetChannel=assets.find(ch=>ch.type===0&&ch.name==='saytara-game-assets');
      if(!assetChannel){
        assetChannel=await guild.channels.create({
          name:'saytara-game-assets',type:0,topic:'Private storage for SAYTARA custom game images',
          permissionOverwrites:[
            {id:guild.id,deny:[PermissionFlagsBits.ViewChannel]},
            {id:client.user.id,allow:[PermissionFlagsBits.ViewChannel,PermissionFlagsBits.SendMessages,PermissionFlagsBits.AttachFiles,PermissionFlagsBits.ReadMessageHistory]}
          ]
        });
      }
      const perms=assetChannel.permissionsFor(guild.members.me);
      if(!perms?.has(PermissionFlagsBits.ViewChannel)||!perms?.has(PermissionFlagsBits.SendMessages)||!perms?.has(PermissionFlagsBits.AttachFiles))return res.status(403).json({error:'البوت لا يملك صلاحية رفع الصور في قناة التخزين'});
      const ext=match[1].toLowerCase()==='jpeg'?'jpg':match[1].toLowerCase();
      const safeName=String(req.body?.fileName||'saytara-game-image').replace(/[^a-zA-Z0-9_-]/g,'_').slice(0,60);
      const sent=await assetChannel.send({files:[{attachment:buffer,name:safeName+'.'+ext}]});
      const attachment=sent.attachments.first();
      if(!attachment?.url)return res.status(500).json({error:'تم رفع الصورة لكن تعذر الحصول على رابطها'});
      res.json({ok:true,imageUrl:attachment.url,assetMessageId:sent.id});
    } catch(error){res.status(400).json({error:error.message||'تعذر رفع الصورة'});}
  });
  app.post('/dashboard/api/games/custom/start-emoji', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const channel=await guild.channels.fetch(String(req.body?.channelId||'')).catch(()=>null);
      if(!channel?.isTextBased()||channel.guildId!==guildId)return res.status(400).json({error:'اختار قناة نصية صحيحة'});
      const perms=channel.permissionsFor(guild.members.me);
      if(!perms?.has(PermissionFlagsBits.ViewChannel)||!perms?.has(PermissionFlagsBits.SendMessages)||!perms?.has(PermissionFlagsBits.EmbedLinks))return res.status(403).json({error:'البوت يحتاج صلاحيات مشاهدة القناة وإرسال الرسائل والروابط المضمنة'});
      const result=await startArabicFilmGame(channel,client);if(!result.ok)return res.status(409).json({error:result.error});res.json({ok:true});
    } catch(error){res.status(400).json({error:error.message||'تعذر تشغيل لعبة الإيموجي'});}
  });
  app.post('/dashboard/api/games/custom/start-image', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const channel=await guild.channels.fetch(String(req.body?.channelId||'')).catch(()=>null);
      if(!channel?.isTextBased()||channel.guildId!==guildId)return res.status(400).json({error:'اختار قناة نصية صحيحة'});
      const perms=channel.permissionsFor(guild.members.me);
      if(!perms?.has(PermissionFlagsBits.ViewChannel)||!perms?.has(PermissionFlagsBits.SendMessages)||!perms?.has(PermissionFlagsBits.EmbedLinks))return res.status(403).json({error:'البوت يحتاج صلاحيات مشاهدة القناة وإرسال الرسائل والروابط المضمنة'});
      const result=await startArabicImageGame(channel,client);if(!result.ok)return res.status(409).json({error:result.error});res.json({ok:true});
    } catch(error){res.status(400).json({error:error.message||'تعذر تشغيل لعبة الصور'});}
  });
  app.get('/dashboard/api/games', async (req, res) => {
    try {
      const commands = [...(client.commands?.values?.() || [])]
        .filter(command => command.category === 'Fun')
        .map(command => {
          const data = command.data?.toJSON?.() || {};
          return { name: data.name || command.name || 'unknown', description: data.description || '', category: command.category || 'Fun' };
        }).sort((a,b) => a.name.localeCompare(b.name));
      res.json({ commands, mafia: getMafiaGameStatus(guildId), saytara: getSaytaraGamesStatus(guildId) });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل الألعاب' }); }
  });
  app.post('/dashboard/api/games/mafia/start', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const channel = await guild.channels.fetch(String(req.body?.channelId || '')).catch(() => null);
      if (!channel?.isTextBased() || !channel.guild || channel.guild.id !== guildId || typeof channel.send !== 'function') return res.status(400).json({ error: 'اختار قناة نصية صحيحة' });
      const perms = channel.permissionsFor(guild.members.me);
      if (!perms?.has(PermissionFlagsBits.ViewChannel) || !perms?.has(PermissionFlagsBits.SendMessages) || !perms?.has(PermissionFlagsBits.EmbedLinks)) return res.status(403).json({ error: 'البوت يحتاج صلاحيات مشاهدة القناة وإرسال الرسائل والروابط المضمنة' });
      const syntheticMessage = { guild, channel, author: actor.user, member: actor, reply: payload => channel.send(payload) };
      const started = await startMafiaLobby(syntheticMessage);
      if (!started) return res.status(400).json({ error: 'تعذر بدء لعبة المافيا' });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر بدء لعبة المافيا' }); }
  });
  app.post('/dashboard/api/games/mafia/cancel', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const cancelled = await cancelMafiaGame(guildId, 'تم إلغاء اللعبة بواسطة إدارة SAYTARA CONTROL');
      if (!cancelled) return res.status(404).json({ error: 'لا توجد لعبة مافيا نشطة' });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر إلغاء اللعبة' }); }
  });
  app.post('/dashboard/api/games/editbattle/start', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const channel=await guild.channels.fetch(String(req.body?.channelId||'')).catch(()=>null);
      if(!channel?.isTextBased()||channel.guildId!==guildId)return res.status(400).json({error:'اختار قناة نصية صحيحة'});
      const perms=channel.permissionsFor(guild.members.me);
      if(!perms?.has(PermissionFlagsBits.ViewChannel)||!perms?.has(PermissionFlagsBits.SendMessages)||!perms?.has(PermissionFlagsBits.EmbedLinks))return res.status(403).json({error:'البوت يحتاج صلاحيات مشاهدة القناة وإرسال الرسائل والروابط المضمنة'});
      const result=await startEditBattle(channel,actor.user);if(!result.ok)return res.status(409).json({error:result.error});res.json({ok:true,theme:result.theme});
    } catch(error){res.status(400).json({error:error.message||'تعذر بدء تحدي الإيديت'});}
  });
  app.post('/dashboard/api/games/mindgames/start', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const channel=await guild.channels.fetch(String(req.body?.channelId||'')).catch(()=>null);
      if(!channel?.isTextBased()||channel.guildId!==guildId)return res.status(400).json({error:'اختار قناة نصية صحيحة'});
      const perms=channel.permissionsFor(guild.members.me);
      if(!perms?.has(PermissionFlagsBits.ViewChannel)||!perms?.has(PermissionFlagsBits.SendMessages)||!perms?.has(PermissionFlagsBits.EmbedLinks))return res.status(403).json({error:'البوت يحتاج صلاحيات مشاهدة القناة وإرسال الرسائل والروابط المضمنة'});
      const result=await startMindGames(channel);if(!result.ok)return res.status(409).json({error:result.error});res.json({ok:true});
    } catch(error){res.status(400).json({error:error.message||'تعذر تشغيل Mind Games'});}
  });
  app.post('/dashboard/api/games/saytara/stop', async (req,res) => {
    try {
      const guild=await client.guilds.fetch(guildId); const actor=await guild.members.fetch(req.dashboardUser.id);
      if(!actor.permissions.has(PermissionFlagsBits.ManageGuild)&&actor.id!==guild.ownerId)return res.status(403).json({error:'تحتاج صلاحية Manage Server'});
      const stopped=await stopSaytaraGame(guildId,'تم إيقاف اللعبة من SAYTARA CONTROL');if(!stopped)return res.status(404).json({error:'لا توجد لعبة SAYTARA نشطة'});res.json({ok:true});
    } catch(error){res.status(400).json({error:error.message||'تعذر إيقاف اللعبة'});}
  });
  app.get('/dashboard/api/games/counting', async (req, res) => {
    try {
      const config = await getCountingGameConfig(client, guildId);
      const { getExpectedCountValue } = await import('../services/countingGameService.js');
      res.json({ config, expected: getExpectedCountValue(config) });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل لعبة العدّ' }); }
  });
  app.post('/dashboard/api/games/counting', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const body = req.body || {};
      if (body.enabled === false) await disableCountingGame(client, guildId);
      else {
        const channel = await guild.channels.fetch(String(body.channelId || '')).catch(() => null);
        const systems = getCountingSystemChoices().map(x => x.value);
        if (!channel?.isTextBased() || !systems.includes(body.system)) return res.status(400).json({ error: 'اختار قناة ونظام عدّ صحيح' });
        await activateCountingGame(client, guildId, channel.id, body.system);
      }
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر تحديث لعبة العدّ' }); }
  });
  app.post('/dashboard/api/games/counting/reset', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      await resetCountingGame(client, guildId, 1);
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر إعادة ضبط اللعبة' }); }
  });
  app.get('/dashboard/api/voice', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const player = client.riffy?.players?.get(guildId);
      const channel = player?.voiceChannel ? guild.channels.cache.get(player.voiceChannel) : null;
      const music = getGuildMusicData(guildId);
      res.json({ connected: Boolean(player && channel), channelId: channel?.id || null, channelName: channel?.name || null, stay: Boolean(music.twentyFourSeven) });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر قراءة حالة الصوت' }); }
  });
  app.post('/dashboard/api/voice', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const body = req.body || {};
      const music = getGuildMusicData(guildId);
      if (body.action === 'leave') {
        const player = client.riffy?.players?.get(guildId);
        if (player) player.destroy();
        music.twentyFourSeven = false;
        await updateGuildConfig(client, guildId, { musicVoice: { enabled: false, channelId: null } });
        return res.json({ ok: true });
      }
      if (body.action !== 'join' || !client.riffy) return res.status(503).json({ error: 'نظام الصوت غير جاهز أو الإجراء غير صالح' });
      const channel = await guild.channels.fetch(String(body.channelId || '')).catch(() => null);
      if (!channel?.isVoiceBased() || !channel.joinable) return res.status(400).json({ error: 'الروم غير صالح أو البوت لا يملك صلاحية الدخول' });
      const me = guild.members.me;
      const perms = channel.permissionsFor(me);
      if (!perms?.has(PermissionFlagsBits.Connect)) return res.status(403).json({ error: 'البوت يحتاج صلاحية Connect في الروم' });
      const textChannel = guild.systemChannel || guild.channels.cache.find(ch => ch.isTextBased() && ch.permissionsFor(me)?.has(PermissionFlagsBits.SendMessages));
      if (!textChannel) return res.status(400).json({ error: 'لا توجد قناة نصية يستطيع البوت استخدامها' });
      const current = client.riffy.players?.get(guildId);
      if (current && current.voiceChannel !== channel.id) current.destroy();
      const player = client.riffy.createConnection({ guildId, voiceChannel: channel.id, textChannel: textChannel.id, deaf: true });
      music.twentyFourSeven = body.stay !== false;
      await updateGuildConfig(client, guildId, { musicVoice: { enabled: music.twentyFourSeven, channelId: channel.id } });
      res.json({ ok: true, channelId: channel.id });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر إدخال البوت للروم' }); }
  });

  app.post('/dashboard/api/settings', async (req, res) => {
    try {
      const channels = req.body?.logging?.channels;
      if (!channels || typeof channels !== 'object' || Array.isArray(channels)) return res.status(400).json({ error: 'إعدادات غير صالحة' });
      const allowed = ['audit','voice','warnings','bans','kicks','timeouts','roles'];
      const guild = await client.guilds.fetch(guildId);
      const clean = {};
      for (const key of allowed) {
        const id = channels[key];
        if (id === null || id === '') { clean[key] = null; continue; }
        const channel = await guild.channels.fetch(String(id)).catch(() => null);
        if (!channel || !channel.isTextBased() || channel.guildId !== guildId) return res.status(400).json({ error: 'قناة غير صالحة في إعداد ' + key });
        clean[key] = channel.id;
      }
      const current = await getGuildConfig(client, guildId);
      await updateGuildConfig(client, guildId, { logging: { ...(current.logging || {}), channels: { ...(current.logging?.channels || {}), ...clean }, enabled: true } });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'فشل حفظ الإعدادات' }); }
  });
  app.get('/dashboard/api/jointocreate', async (req, res) => {
    try {
      const config = await getJoinToCreateConfig(client, guildId);
      const welcomePanel = config.welcomePanel || {};
      res.json({ config: {
        enabled: Boolean(config.enabled),
        triggerChannels: Array.isArray(config.triggerChannels) ? config.triggerChannels : [],
        userLimit: Number(config.userLimit) || 0,
        bitrate: Number(config.bitrate) || 64000,
        channelNameTemplate: config.channelNameTemplate || "{username}'s Room",
        welcomePanel: {
          title: typeof welcomePanel.title === 'string' ? welcomePanel.title : '🎧 SAYTARA | Temporary Voice',
          description: typeof welcomePanel.description === 'string' ? welcomePanel.description : 'أهلاً بيك في رومك الخاص! استخدم الأزرار بالأسفل للتحكم في الروم.',
          footer: typeof welcomePanel.footer === 'string' ? welcomePanel.footer : 'SAYTARA Voice System',
          color: /^#[0-9a-fA-F]{6}$/.test(welcomePanel.color || '') ? welcomePanel.color : '#8B5CF6',
          imageUrl: typeof welcomePanel.imageUrl === 'string' ? welcomePanel.imageUrl : ''
        }
      }});
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل إعدادات Join to Create' }); }
  });
  app.post('/dashboard/api/jointocreate', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const body = req.body || {};
      const current = await getJoinToCreateConfig(client, guildId);
      if (body.welcomePanel !== undefined) {
        const panel = body.welcomePanel;
        if (!panel || typeof panel !== 'object' || Array.isArray(panel)) return res.status(400).json({ error: 'إعدادات رسالة التحكم غير صحيحة' });
        const title = String(panel.title ?? '').trim();
        const description = String(panel.description ?? '').trim();
        const footer = String(panel.footer ?? '').trim();
        const color = String(panel.color ?? '#8B5CF6');
        const imageUrl = String(panel.imageUrl ?? '').trim();
        if (title.length > 256 || description.length > 4096 || footer.length > 2048 || !/^#[0-9a-fA-F]{6}$/.test(color) || imageUrl.length > 1000) return res.status(400).json({ error: 'راجع طول النصوص أو لون الرسالة أو رابط الصورة' });
        if (imageUrl) {
          let parsed;
          try { parsed = new URL(imageUrl); } catch { return res.status(400).json({ error: 'رابط الصورة غير صحيح' }); }
          if (parsed.protocol !== 'https:') return res.status(400).json({ error: 'رابط الصورة يجب أن يبدأ بـ https' });
        }
        await saveJoinToCreateConfig(client, guildId, { ...current, welcomePanel: { title, description, footer, color, imageUrl } });
        return res.json({ ok: true });
      }
      if (!Array.isArray(body.triggerChannels) || !Number.isInteger(body.userLimit) || body.userLimit < 0 || body.userLimit > 99 || !Number.isInteger(body.bitrate) || body.bitrate < 8000 || body.bitrate > 384000 || typeof body.channelNameTemplate !== 'string' || !body.channelNameTemplate.trim() || body.channelNameTemplate.length > 90) return res.status(400).json({ error: 'إعدادات Join to Create غير صحيحة' });
      const validChannels = [];
      for (const id of [...new Set(body.triggerChannels)].slice(0,20)) {
        const channel = await guild.channels.fetch(String(id)).catch(() => null);
        if (!channel?.isVoiceBased() || channel.guildId !== guildId) return res.status(400).json({ error: 'كل قنوات الإنشاء يجب أن تكون قنوات صوتية من نفس السيرفر' });
        validChannels.push(channel.id);
      }
      await saveJoinToCreateConfig(client, guildId, { ...current, enabled: body.enabled === true, triggerChannels: validChannels, userLimit: body.userLimit, bitrate: body.bitrate, channelNameTemplate: body.channelNameTemplate.trim() });
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر حفظ إعدادات Join to Create' }); }
  });
  app.get('/dashboard/api/counters', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const counters = await getServerCounters(client, guildId);
      res.json({ counters: counters.map(counter => ({ ...counter, channelName: guild.channels.cache.get(counter.channelId)?.name || null, label: COUNTER_TYPE_CONFIG[counter.type]?.label || counter.type })) });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل العدادات' }); }
  });
  app.post('/dashboard/api/counters', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const counters = await getServerCounters(client, guildId);
      if (req.body?.action === 'remove') {
        const next = counters.filter(counter => counter.id !== String(req.body.id || ''));
        if (next.length === counters.length) return res.status(404).json({ error: 'العداد غير موجود' });
        await saveServerCounters(client, guildId, next);
        return res.json({ ok: true });
      }
      const channel = await guild.channels.fetch(String(req.body?.channelId || '')).catch(() => null);
      const type = String(req.body?.type || '');
      if (!channel?.isVoiceBased() || channel.guildId !== guildId || !Object.prototype.hasOwnProperty.call(COUNTER_TYPE_CONFIG, type)) return res.status(400).json({ error: 'اختار قناة صوتية ونوع عداد صحيح' });
      if (counters.some(counter => counter.channelId === channel.id)) return res.status(409).json({ error: 'القناة دي مرتبطة بعداد بالفعل' });
      const counter = { id: randomBytes(8).toString('hex'), type, channelId: channel.id, guildId, enabled: true, createdAt: new Date().toISOString() };
      const next = [...counters, counter];
      await saveServerCounters(client, guildId, next);
      await updateCounter(client, guild, counter);
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر تحديث العدادات' }); }
  });
  app.get('/dashboard/api/commands', async (req, res) => {
    try {
      const commands = [...(client.commands?.values?.() || [])].map(command => {
        const data = command.data?.toJSON?.() || {};
        return {
          name: data.name || command.name || 'unknown',
          description: data.description || '',
          category: command.category || 'Other',
          options: (data.options || []).map(option => ({ name: option.name, required: Boolean(option.required), type: option.type }))
        };
      }).sort((a,b) => (a.category || '').localeCompare(b.category || '') || a.name.localeCompare(b.name));
      res.json({ commands });
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل قائمة الأوامر' }); }
  });
  app.get('/dashboard/api/server-settings', async (req, res) => {
    try {
      const config = await getGuildConfig(client, guildId);
      res.json({ config: {
        welcomeChannel: config.welcomeChannel || null,
        autoRole: config.autoRole || null,
        birthdayChannelId: config.birthdayChannelId || null,
        birthdayRoleId: config.birthdayRoleId || null,
        welcomeMessage: config.welcomeMessage || 'Welcome {user} to {server}!',
        boostChannelId: config.boostChannelId || null,
        boostMessage: config.boostMessage || 'شكراً {user} على دعمك لسيرفر {server}! ❤️\nدعمك بيفرق معانا وبيساعد مجتمعنا يكبر ويقدم الأفضل. نورت عيلة SAYTARA! 🚀'
      }});
    } catch (error) { res.status(500).json({ error: error.message || 'تعذر تحميل إعدادات السيرفر' }); }
  });
  app.post('/dashboard/api/server-settings', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      const actor = await guild.members.fetch(req.dashboardUser.id);
      if (!actor.permissions.has(PermissionFlagsBits.ManageGuild) && actor.id !== guild.ownerId) return res.status(403).json({ error: 'تحتاج صلاحية Manage Server' });
      const body = req.body || {};
      const clean = {};
      for (const [key, field] of [['welcomeChannel','channel'],['birthdayChannelId','channel'],['boostChannelId','channel'],['autoRole','role'],['birthdayRoleId','role']]) {
        const id = body[key];
        if (!id) { clean[key] = null; continue; }
        const item = field === 'channel'
          ? await guild.channels.fetch(String(id)).catch(() => null)
          : await guild.roles.fetch(String(id)).catch(() => null);
        if (!item || (field === 'channel' && (!item.isTextBased() || item.guildId !== guildId)) || (field === 'role' && (item.managed || !item.editable))) return res.status(400).json({ error: 'اختيار غير صالح في إعداد ' + key });
        if (field === 'role' && actor.id !== guild.ownerId && actor.roles.highest.position <= item.position) return res.status(403).json({ error: 'رتبتك لا تسمح بتعيين هذه الرتبة' });
        clean[key] = item.id;
      }
      clean.welcomeMessage = String(body.welcomeMessage || '').trim().slice(0,1800) || 'Welcome {user} to {server}!';
      clean.boostMessage = String(body.boostMessage || '').trim().slice(0,1800) || 'شكراً {user} على دعمك لسيرفر {server}! ❤️\nدعمك بيفرق معانا وبيساعد مجتمعنا يكبر ويقدم الأفضل. نورت عيلة SAYTARA! 🚀';
      await updateGuildConfig(client, guildId, clean);
      res.json({ ok: true });
    } catch (error) { res.status(400).json({ error: error.message || 'تعذر حفظ إعدادات السيرفر' }); }
  });
  app.post('/dashboard/logout', (req, res) => {
    const origin = req.get('origin');
    if (origin && origin !== req.protocol + '://' + req.get('host')) return res.status(403).json({ error: 'Invalid request origin' });
    clearCookie(res, COOKIE);
    res.json({ ok: true });
  });
}

function awaitExpressJson() {
  return (req, res, next) => {
    let body = '';
    req.on('data', chunk => { body += chunk; if (body.length > 6 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      if (!body) { req.body = {}; return next(); }
      try { req.body = JSON.parse(body); next(); } catch { res.status(400).json({ error: 'JSON غير صالح' }); }
    });
  };
}
