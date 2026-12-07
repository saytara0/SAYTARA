import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { PermissionFlagsBits } from 'discord.js';
import { ModerationService } from '../services/moderation/moderationService.js';
import { getGuildConfig, updateGuildConfig } from '../services/config/guildConfig.js';

const COOKIE = 'saytara_dashboard';
const STATE_COOKIE = 'saytara_oauth_state';
const SESSION_TTL = 7 * 24 * 60 * 60;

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
</nav><div class="sidefoot">SAYTARA CONTROL · لوحة خاصة وآمنة</div></aside>
<main class="main"><header class="top"><div><div class="eyebrow">CONTROL CENTER / SAYTARA</div><h1 id="pageTitle">الرئيسية</h1><div class="sub" id="guildName">جاري تحميل بيانات السيرفر...</div></div><div class="user"><img id="avatar" class="avatar" alt=""><div><strong id="userName">Admin</strong><div class="sub">مدير لوحة التحكم</div></div><button id="logout" class="btn secondary">خروج</button></div></header>
<section id="home" class="section active"><div class="grid">
<div class="stat"><span class="ico">◉</span><small>حالة البوت</small><strong id="botStatus">...</strong><span class="status"><span class="dot"></span> متصل</span></div>
<div class="stat"><span class="ico">♙</span><small>أعضاء السيرفر</small><strong id="memberCount">—</strong></div>
<div class="stat"><span class="ico">⌘</span><small>أوامر البوت</small><strong id="commandCount">—</strong></div>
<div class="stat"><span class="ico">◷</span><small>مدة التشغيل</small><strong id="uptime">—</strong></div>
</div><div class="two"><div class="card"><h2>حالة النظام</h2><p>معلومات مباشرة من خدمة البوت على Railway</p><div id="systemInfo" class="muted">تحميل...</div></div><div class="card"><h2>اختصارات سريعة</h2><p>أهم أدوات الإدارة في مكان واحد</p><div class="row"><button class="btn" data-jump="moderation">إجراء إداري</button><button class="btn secondary" data-jump="logs">إعدادات السجلات</button></div></div></div></section>
<section id="members" class="section"><div class="card"><div class="row" style="justify-content:space-between"><div><h2>أعضاء السيرفر</h2><p>عرض الأعضاء وإدارة العضويات والرتب من لوحة واحدة.</p></div><button class="btn secondary" id="refreshMembers">تحديث القائمة</button></div><div class="field"><label>بحث بالاسم أو اسم المستخدم أو ID</label><input id="memberSearch" placeholder="اكتب اسم العضو أو Discord ID..."></div><div class="muted" id="memberCountLabel">جاري تحميل الأعضاء...</div><div style="overflow:auto;margin-top:12px"><table class="table"><thead><tr><th>العضو</th><th>الرتب</th><th>تاريخ الانضمام</th><th>إجراءات</th></tr></thead><tbody id="membersTable"><tr><td colspan="4">جاري التحميل...</td></tr></tbody></table></div><div class="row" style="justify-content:flex-end;margin-top:14px"><span class="muted" id="memberPageLabel">صفحة 1</span><button class="btn secondary" id="nextMembers">تحميل المزيد</button></div><div class="notice">الإجراءات الإدارية تظل خاضعة لصلاحياتك ورتبتك ورتبة البوت داخل Discord.</div></div></section>
<section id="moderation" class="section"><div class="card"><h2>تنفيذ عقوبة</h2><p>كل إجراء يخضع لصلاحيات Discord وترتيب الرتب، ويتم تسجيله باسم حسابك.</p><div class="two"><div class="field"><label>Discord User ID</label><input id="targetId" placeholder="مثال: 123456789012345678"></div><div class="field"><label>نوع الإجراء</label><select id="action"><option value="timeout">تايم / Timeout</option><option value="kick">طرد / Kick</option><option value="ban">حظر / Ban</option><option value="untimeout">فك التايم</option></select></div></div><div class="two"><div class="field" id="durationField"><label>مدة التايم</label><select id="duration"><option value="300000">5 دقائق</option><option value="600000">10 دقائق</option><option value="1800000">30 دقيقة</option><option value="3600000">ساعة</option><option value="21600000">6 ساعات</option><option value="86400000">يوم</option><option value="604800000">أسبوع</option><option value="2419200000">28 يوم</option></select></div><div class="field"><label>السبب</label><input id="reason" placeholder="اكتب سبب الإجراء"></div></div><button class="btn danger" id="moderate">تنفيذ الإجراء</button><div class="notice">تنبيه: الحظر والطرد والتايم إجراءات مباشرة على السيرفر. راجع الـ ID والسبب قبل التنفيذ.</div></div></section>
<section id="roles" class="section"><div class="card"><h2>إدارة الرتب</h2><p>إضافة أو إزالة رتبة من عضو باستخدام Discord IDs.</p><div class="two"><div class="field"><label>Discord User ID</label><input id="roleUserId" placeholder="ID العضو"></div><div class="field"><label>الرتبة</label><select id="roleId"><option value="">تحميل الرتب...</option></select></div></div><div class="row"><button class="btn" id="addRole">إضافة الرتبة</button><button class="btn danger" id="removeRole">إزالة الرتبة</button></div></div><div class="card"><h2>معلومة مهمة</h2><p>لا يمكن للموقع تجاوز صلاحيات Discord أو رتبة البوت. لو الرتبة أعلى من رتبة البوت، لازم ترفع رتبة البوت من إعدادات السيرفر.</p></div></section>
<section id="logs" class="section"><div class="card"><h2>قنوات سجلات الإدارة</h2><p>حدد القناة التي يستقبل فيها كل نوع من سجلات البوت. التغييرات تُحفظ في قاعدة بيانات السيرفر.</p><div id="logFields" class="two"></div><div class="row"><button class="btn" id="saveLogs">حفظ الإعدادات</button><span class="muted" id="logStatus"></span></div></div></section>
</main></div><div id="toast" class="toast"></div>
<script>
const $=id=>document.getElementById(id);let metadata=null;
async function api(path,options={}){const res=await fetch('/dashboard/api'+path,{credentials:'same-origin',headers:{'Content-Type':'application/json',...(options.headers||{})},...options});const data=await res.json().catch(()=>({}));if(!res.ok)throw new Error(data.error||'حدث خطأ في الطلب');return data}
function toast(msg){$('toast').textContent=msg;$('toast').classList.add('show');setTimeout(()=>$('toast').classList.remove('show'),3500)}
function duration(ms){const s=Math.floor(ms/1000);if(s<60)return s+' ثانية';if(s<3600)return Math.floor(s/60)+' دقيقة';if(s<86400)return Math.floor(s/3600)+' ساعة';return Math.floor(s/86400)+' يوم'}
function showPage(page){document.querySelectorAll('.section').forEach(x=>x.classList.toggle('active',x.id===page));document.querySelectorAll('.nav button').forEach(x=>x.classList.toggle('active',x.dataset.page===page));$('pageTitle').textContent=({home:'الرئيسية',members:'الأعضاء',moderation:'الإدارة والعقوبات',roles:'الأعضاء والرتب',logs:'سجلات الإدارة'})[page]||'الرئيسية';if(page==='members'&&!membersLoaded)loadMembers(true)}
document.querySelectorAll('[data-page]').forEach(b=>b.onclick=()=>showPage(b.dataset.page));document.querySelectorAll('[data-jump]').forEach(b=>b.onclick=()=>showPage(b.dataset.jump));
async function load(){if(new URLSearchParams(location.search).get('setup')==='required')$('loginText').textContent='لازم نكمل إعداد تسجيل دخول Discord بإضافة OAuth Client Secret و Session Secret في Railway Variables.';try{const s=await api('/session');if(!s.authenticated){$('login').classList.remove('hidden');return}
$('login').classList.add('hidden');$('app').classList.remove('hidden');$('userName').textContent=s.user.username;$('avatar').src=s.user.avatar||'';const d=await api('/overview');$('guildName').textContent=d.guild.name;$('memberCount').textContent=d.guild.memberCount.toLocaleString('en-US');$('commandCount').textContent=d.bot.commandCount;$('botStatus').textContent=d.bot.ready?'Online':'Offline';$('uptime').textContent=duration(d.bot.uptime);$('systemInfo').textContent='قاعدة البيانات: '+d.bot.database+' · السيرفر: '+d.guild.name;
metadata=await api('/metadata');$('roleId').innerHTML=metadata.roles.map(r=>'<option value="'+r.id+'">'+escapeHtml(r.name)+'</option>').join('');const opts='<option value="">بدون تحديد</option>'+metadata.channels.map(c=>'<option value="'+c.id+'"># '+escapeHtml(c.name)+'</option>').join('');const keys=[['audit','السجل العام'],['voice','سجل الصوت'],['warnings','سجل التحذيرات'],['bans','سجل الحظر'],['kicks','سجل الطرد'],['timeouts','سجل التايم'],['roles','سجل الرتب']];$('logFields').innerHTML=keys.map(([k,label])=>'<div class="field"><label>'+label+'</label><select data-log="'+k+'">'+opts+'</select></div>').join('');keys.forEach(([k])=>{const el=document.querySelector('[data-log="'+k+'"]');el.value=d.settings.logging?.channels?.[k]||''});}catch(e){$('login').classList.remove('hidden');$('loginText').textContent=e.message}}
function escapeHtml(v){return String(v).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]))}
let membersLoaded=false, memberRows=[], memberAfter=null, memberPage=1, memberHasMore=false, memberLoading=false;
async function loadMembers(reset=false){if(memberLoading)return;memberLoading=true;if(reset){memberRows=[];memberAfter=null;memberPage=1;$('membersTable').innerHTML='<tr><td colspan="4">جاري تحميل الأعضاء...</td></tr>'}try{const q=new URLSearchParams({limit:'100'});if(memberAfter)q.set('after',memberAfter);const d=await api('/members?'+q.toString());memberRows=reset?d.members:[...memberRows,...d.members];memberAfter=d.nextAfter;memberHasMore=d.hasMore;membersLoaded=true;renderMembers()}catch(e){$('membersTable').innerHTML='<tr><td colspan="4">'+escapeHtml(e.message)+'</td></tr>'}finally{memberLoading=false;$('nextMembers').disabled=!memberHasMore;$('memberPageLabel').textContent='صفحة '+memberPage}}
function renderMembers(){const term=$('memberSearch').value.trim().toLowerCase();const filtered=memberRows.filter(m=>[m.username,m.displayName,m.id,...m.roles.map(r=>r.name)].join(' ').toLowerCase().includes(term));$('memberCountLabel').textContent='تم تحميل '+memberRows.length+' عضو'+(memberHasMore?' · توجد نتائج أخرى':' · نهاية القائمة');$('membersTable').innerHTML=filtered.length?filtered.map(m=>'<tr><td><div class="row"><img src="'+escapeHtml(m.avatar||'')+'" style="width:32px;height:32px;border-radius:50%" alt=""><div><strong>'+escapeHtml(m.displayName)+'</strong><div class="muted">'+escapeHtml(m.username)+' · '+m.id+(m.bot?' · BOT':'')+'</div></div></div></td><td>'+escapeHtml(m.roles.map(r=>r.name).join('، ')||'بدون رتب')+'</td><td>'+escapeHtml(m.joinedAt?new Date(m.joinedAt).toLocaleDateString('ar-EG'):'—')+'</td><td><div class="row"><button class="btn secondary" data-member-action="timeout" data-id="'+m.id+'">تايم</button><button class="btn secondary" data-member-action="kick" data-id="'+m.id+'">طرد</button><button class="btn danger" data-member-action="ban" data-id="'+m.id+'">حظر</button></div></td></tr>').join(''):'<tr><td colspan="4">لا توجد نتائج مطابقة في الأعضاء المحمّلين.</td></tr>'}
$('memberSearch').oninput=renderMembers;$('refreshMembers').onclick=()=>loadMembers(true);$('nextMembers').onclick=async()=>{if(!memberHasMore)return;memberPage++;await loadMembers(false)};
$('membersTable').onclick=async e=>{const b=e.target.closest('[data-member-action]');if(!b)return;const action=b.dataset.memberAction,id=b.dataset.id,reason=prompt('اكتب سبب الإجراء:');if(!reason)return;const durationMs=action==='timeout'?Number(prompt('مدة التايم بالملي ثانية (3600000 = ساعة):','3600000')):undefined;if(action==='timeout'&&(!Number.isFinite(durationMs)||durationMs<60000||durationMs>2419200000))return toast('مدة التايم غير صحيحة');if(!confirm('تأكيد تنفيذ '+action+' على العضو '+id+'؟'))return;try{await api('/moderation',{method:'POST',body:JSON.stringify({targetId:id,action,reason,durationMs})});toast('تم تنفيذ الإجراء');if(action==='kick'||action==='ban')loadMembers(true)}catch(err){toast(err.message)}};

$('moderate').onclick=async()=>{const body={targetId:$('targetId').value.trim(),action:$('action').value,durationMs:Number($('duration').value),reason:$('reason').value.trim()};if(!body.targetId||!body.reason)return toast('اكتب ID العضو والسبب أولاً');if(!confirm('متأكد من تنفيذ الإجراء؟'))return;try{await api('/moderation',{method:'POST',body:JSON.stringify(body)});toast('تم تنفيذ الإجراء بنجاح');}catch(e){toast(e.message)}};
$('action').onchange=()=>{$('durationField').classList.toggle('hidden',$('action').value!=='timeout')};
async function role(action){const body={action,targetId:$('roleUserId').value.trim(),roleId:$('roleId').value};if(!body.targetId||!body.roleId)return toast('أدخل ID العضو وحدد الرتبة');try{await api('/role',{method:'POST',body:JSON.stringify(body)});toast(action==='add'?'تمت إضافة الرتبة':'تمت إزالة الرتبة')}catch(e){toast(e.message)}}
$('addRole').onclick=()=>role('add');$('removeRole').onclick=()=>role('remove');
$('saveLogs').onclick=async()=>{const channels={};document.querySelectorAll('[data-log]').forEach(el=>channels[el.dataset.log]=el.value||null);try{await api('/settings',{method:'POST',body:JSON.stringify({logging:{channels}})});$('logStatus').textContent='تم الحفظ بنجاح';toast('تم حفظ قنوات السجلات')}catch(e){toast(e.message)}};
$('logout').onclick=async()=>{await fetch('/dashboard/logout',{method:'POST'});location.reload()};
load();
</script></body></html>`;
}

export function mountDashboard(app, client) {
  const guildId = process.env.DASHBOARD_GUILD_ID || process.env.GUILD_ID;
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
      const after = /^\\d{17,20}$/.test(String(req.query.after || '')) ? String(req.query.after) : undefined;
      const fetched = await guild.members.fetch({ limit, ...(after ? { after } : {}) });
      const members = [...fetched.values()].sort((a,b)=>a.id.localeCompare(b.id)).map(m => ({
        id:m.id, username:m.user.username, displayName:m.displayName, bot:m.user.bot,
        avatar:m.user.displayAvatarURL({size:64}), joinedAt:m.joinedAt?.toISOString() || null,
        roles:m.roles.cache.filter(r=>r.id!==guild.id).map(r=>({id:r.id,name:r.name}))
      }));
      const lastId = members.at(-1)?.id || after || null;
      res.json({members, nextAfter:lastId, hasMore:members.length===limit});
    } catch (error) { res.status(500).json({error:error.message || 'تعذر تحميل الأعضاء'}); }
  });
  app.get('/dashboard/api/metadata', async (req, res) => {
    try {
      const guild = await client.guilds.fetch(guildId);
      await guild.channels.fetch();
      await guild.roles.fetch();
      res.json({
        channels: guild.channels.cache.filter(c => c.isTextBased() && c.guild).map(c => ({ id: c.id, name: c.name })).sort((a,b)=>a.name.localeCompare(b.name)),
        roles: guild.roles.cache.filter(r => r.id !== guild.id && !r.managed).map(r => ({ id: r.id, name: r.name, position: r.position })).sort((a,b)=>b.position-a.position),
      });
    } catch { res.status(500).json({ error: 'تعذر تحميل القنوات والرتب' }); }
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
    req.on('data', chunk => { body += chunk; if (body.length > 32768) req.destroy(); });
    req.on('end', () => {
      if (!body) { req.body = {}; return next(); }
      try { req.body = JSON.parse(body); next(); } catch { res.status(400).json({ error: 'JSON غير صالح' }); }
    });
  };
}
