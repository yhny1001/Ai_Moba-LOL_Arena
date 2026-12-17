import {games, defaultGameId, readCurrentGame} from './record-data.js';
import {loadPlayerFaces} from './player-faces.js';
import {pregameSheets, drawPregame} from './pregame.js';
import {gameSheets, drawGameSheet} from './game-boards.js';
import {line, txt, BLUE, GRAY, roleCodes} from './board-kit.js';
import {scrimsFor} from './scrims.js';

const $ = id => document.getElementById(id);
const canvas = document.querySelector('canvas');
const context = canvas.getContext('2d', {alpha:false});
const assets = {};
const groups = [
  ['赛前',pregameSheets.map(([id])=>id)],
  ['BP',['draft']],
  ['局内',['hud','fight','tactics','moment']],
  ['赛后',['postgame','matchups','mvp','awards']],
  ['局间与收播',['interval','outro']],
];
const names = new Map([...pregameSheets, ...gameSheets]);
const sheets = groups.flatMap(([group, ids]) => ids.map(id => ({group,id,title:names.get(id)})));
const seatPages = new Set(['profile','player','pool','impact','strategy','moment']);
const roundPages = new Set(['hud','fight','tactics','moment']);
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const secondsPerSheet = 8;
const duration = sheets.length * secondsPerSheet;
const curtain = document.createElement('canvas');
curtain.width = canvas.width;
curtain.height = canvas.height;
const lastFrame = curtain.getContext('2d',{alpha:false});

const params = new URLSearchParams(location.search);
const current = readCurrentGame();
const archive = current ? [...games.filter(g => g.id !== current.id),current].sort((a,b)=>a.date.localeCompare(b.date)) : games;
const requested = params.get('match');
let match = (requested === 'current' ? current : archive.find(g=>g.id===requested))
  || archive.find(g=>g.id===defaultGameId);
let focusSeat = match.players.some(p=>p.seat===params.get('seat')) ? params.get('seat') : 'B3';
let turn = match.highlight.turn;
let draftStep = null;
let active = -1;
let position = 0;
let playing = false;
let wiping = false;
let ready = false;
let lastTick = null;
let animation = 0;
let roundTimer = null;
let paintedAt = '';
const choose = $('sheet');
const loading = $('loading');

function savedPrediction() {
  try { return localStorage.getItem('rift-prediction.'+match.id); }
  catch { return null; }
}
let prediction = savedPrediction();

function timestamp(seconds) {
  const value = Math.floor(seconds);
  return [Math.floor(value/60),value%60].map(n=>String(n).padStart(2,'0')).join(':');
}
function storeLocation(id) {
  const url = new URL(location.href);
  url.hash = id;
  url.searchParams.set('match',match===current?'current':match.id);
  if (seatPages.has(id)) url.searchParams.set('seat',focusSeat);
  else url.searchParams.delete('seat');
  if (roundPages.has(id)) url.searchParams.set('turn',turn);
  else url.searchParams.delete('turn');
  if (url.href !== location.href) history.replaceState(null,'',url);
}
function selectedHash() {
  const index = sheets.findIndex(s=>s.id===location.hash.slice(1));
  return Math.max(0,index);
}
function sheetControls(index) {
  const {id,group,title} = sheets[index];
  choose.value = id;
  $('seat-tools').hidden = !seatPages.has(id);
  $('turn-tools').hidden = !roundPages.has(id);
  $('draft-tools').hidden = id!=='draft' || !match.draft.length;
  $('votes').hidden = id!=='prediction';
  document.querySelectorAll('.phases button').forEach(b=>{
    b.setAttribute('aria-pressed',String(b.textContent===group));
  });
  $('page-number').textContent = String(index+1).padStart(2,'0')+' / '+sheets.length;
  let description=match.teams.blue.name+' 对 '+match.teams.red.name;
  if (id==='lineup') {
    description=Object.entries(roleCodes).map(([role,code])=>{
      const players=match.players.filter(p=>p.role===role).map(p=>match.teams[p.side].name+' '+p.name+'，'+(p.hero||'模型未记录'));
      return code+'：'+players.join(' 对 ');
    }).join('。');
  } else if (id==='form') {
    const series=scrimsFor(match);
    description=series.length ? 'v1.5 离线训练赛共 '+series.length+' 局，'+['blue','red'].map(side=>
      match.teams[side].name+' '+series.filter(g=>g.winner===side).length+' 胜').join('，') : '暂无这两套首发的训练赛记录';
  }
  canvas.setAttribute('aria-label',title+' · '+description);
  storeLocation(id);
}
function setupMatch() {
  $('match').value = match.id;
  document.title=match.title+' · 5v5 赛事演播台';
  $('source').textContent = match.sourceType+' · '+match.turns+' 回合';
  $('seat').replaceChildren(...match.players.map(p=>new Option(p.seat+' · '+p.roleName+' '+p.name,p.seat)));
  $('seat').value = focusSeat;
  $('turn').replaceChildren(...match.frames.filter(f=>f.turn>0).map(f=>
    new Option('R'+f.turn+(f.turn===match.highlight.turn?' · 关键回合':''),String(f.turn))));
  $('turn').value = turn;
  $('draft-step').replaceChildren(new Option('开局 · 尚未禁选','0'),...match.draft.map((step,i)=>
    new Option(String(i+1).padStart(2,'0')+' · '+match.teams[step.side].name+' '+(step.action==='ban'?'禁用':'选用'),i+1)));
  for (const button of $('votes').querySelectorAll('button')) {
    button.textContent = match.teams[button.dataset.side].name;
    button.setAttribute('aria-pressed',String(button.dataset.side===prediction));
  }
}

function drawCurtain(time) {
  const f = Math.max(0,Math.min(1,time/.4));
  const edge = -160 + 1760*f*f*(3-2*f);
  context.save();
  context.beginPath();
  context.moveTo(edge+150,0); context.lineTo(1600,0); context.lineTo(1600,900); context.lineTo(edge,900);
  context.closePath();context.clip();
  context.drawImage(curtain,0,0);
  line(context,edge+150,0,edge,900,'#647dff',12);
  context.restore();
}

function paint(transition=false) {
  const index = Math.min(sheets.length-1,Math.floor(position/secondsPerSheet));
  const {id} = sheets[index];
  const elapsed = position - index*secondsPerSheet;
  if (active!==index) {
    wiping = transition && active>=0 && !reduced.matches;
    if (wiping) lastFrame.drawImage(canvas,0,0);
    if (active>=0 && sheets[active].id==='draft') draftStep=null;
    active=index;
    sheetControls(index);
  }
  const frameTime = reduced.matches ? 5 : Math.min(5,elapsed);
  const step = draftStep ?? (id==='draft' ? Math.min(match.draft.length,Math.floor(frameTime/3.5*match.draft.length)) : 0);
  const key = [match.id,id,focusSeat,turn,prediction,step,frameTime.toFixed(3)].join('/');
  if (key!==paintedAt || wiping) {
    const view = {match,archive,assets,focusSeat,turn,prediction,draftStep:step};
    if (index<pregameSheets.length) {
      context.drawImage(assets.background,0,0,1600,900);
      drawPregame(context,id,view,frameTime);
      line(context,72,837,1528,837,'#bcc8de');
      txt(context,'AI MOBA   /   5V5',72,871,20,BLUE,760);
      const footerSource=id==='form' ? match.teams.blue.name+'   vs   '+match.teams.red.name : match.sourceType+'  ·  v'+match.version;
      txt(context,footerSource,1528,871,19,GRAY,580,'right');
    } else {
      drawGameSheet(context,id,view,frameTime);
    }
    if (wiping && elapsed<.4) drawCurtain(elapsed);
    else wiping=false;
    if (id==='draft') $('draft-step').value=String(step);
    paintedAt=key;
  }
  $('seek').value=position;
  if ($('clock').value!==timestamp(position)) $('clock').value=timestamp(position);
  $('seek').setAttribute('aria-valuetext',sheets[index].title+' '+timestamp(position));
}

function stopRounds() {
  clearInterval(roundTimer);
  roundTimer=null;
  $('round-play').textContent='连看回合';
}

function setPlaying(value) {
  playing=value;
  cancelAnimationFrame(animation);
  lastTick=null;
  if (value) {
    stopRounds();
    if (!document.hidden) animation=requestAnimationFrame(tick);
  }
  $('play').textContent=playing?'暂停':position>=duration?'从头播放':'播放';
}

function tick(now) {
  if (!playing || document.hidden) return;
  if (lastTick!==null) position=Math.min(duration,position+(now-lastTick)/1000);
  lastTick=now;
  paint(true);
  if (position>=duration) setPlaying(false);
  else animation=requestAnimationFrame(tick);
}

function jump(index,run) {
  stopRounds();
  draftStep=null;
  position=index*secondsPerSheet+(run?0:4.5);
  lastTick=null;
  paint(run);
  setPlaying(run);
}

function inspectRound(n) {
  turn=n;
  $('turn').value=String(turn);
  position=active*secondsPerSheet+4.5;
  wiping=false;
  paint();
  storeLocation(sheets[active].id);
}

function stopAndInspect() {
  stopRounds();
  setPlaying(false);
  wiping=false;
  position=active*secondsPerSheet+4.5;
}

for (const [label,ids] of groups) {
  const optgroup=document.createElement('optgroup');
  optgroup.label=label;
  optgroup.append(...ids.map(id=>new Option(names.get(id),id)));
  choose.append(optgroup);
  const button=document.createElement('button');
  button.type='button';button.textContent=label;button.disabled=true;
  button.addEventListener('click',()=>jump(sheets.findIndex(s=>s.group===label),playing));
  document.querySelector('.phases').append(button);
}
$('match').replaceChildren(...archive.map((g,i)=>new Option(g.title+' · G'+String(i+1).padStart(2,'0')+' · v'+g.version,g.id)).reverse());
$('end').textContent=timestamp(duration);
$('seek').max=duration;
if (requested && !(requested==='current' ? current : archive.some(g=>g.id===requested))) {
  loading.textContent=requested==='current'?'当前对局已失效。':'未找到这场对局。';
  const link=document.createElement('a');
  link.href='index.html';link.textContent='打开 5v5 演播档案';
  loading.append(' ',link);
} else {
  load().catch(error=>{
    console.error(error);
    loading.textContent='对局页面载入失败，请刷新重试。';
  });
}

choose.addEventListener('change',()=>jump(sheets.findIndex(s=>s.id===choose.value),playing));
$('match').addEventListener('change',()=>{
  match=archive.find(g=>g.id===$('match').value);
  turn=match.highlight.turn;prediction=savedPrediction();draftStep=null;
  const index=active;
  active=-1;
  setupMatch();
  jump(index,playing);
});
$('seat').addEventListener('change',()=>{
  stopAndInspect();focusSeat=$('seat').value;paint();storeLocation(sheets[active].id);
});
$('turn').addEventListener('change',()=>{
  stopAndInspect();inspectRound(Number($('turn').value));
});
$('round-play').addEventListener('click',()=>{
  if (roundTimer) { stopRounds(); return; }
  setPlaying(false);
  if (turn>=match.turns) inspectRound(1);
  $('round-play').textContent='暂停回合';
  roundTimer=setInterval(()=>{
    inspectRound(Math.min(match.turns,turn+1));
    if (turn>=match.turns) stopRounds();
  },850);
});
$('draft-step').addEventListener('change',()=>{
  stopAndInspect();draftStep=Number($('draft-step').value);paint();
});
$('votes').addEventListener('click',event=>{
  const side=event.target.closest('button')?.dataset.side;
  if (!side) return;
  stopAndInspect();prediction=side;
  try { localStorage.setItem('rift-prediction.'+match.id,side); } catch { /* Keep the choice for this session. */ }
  for (const button of $('votes').querySelectorAll('button')) button.setAttribute('aria-pressed',String(button.dataset.side===side));
  paint();
});
$('play').addEventListener('click',()=>{
  if (position>=duration) jump(0,true);
  else {
    if (!playing && draftStep!==null && sheets[active].id==='draft' && match.draft.length) {
      position=active*secondsPerSheet+3.5*draftStep/match.draft.length;
      draftStep=null;
    }
    setPlaying(!playing);
  }
});
$('replay').addEventListener('click',()=>jump(active,true));
$('seek').addEventListener('input',()=>{
  stopRounds();draftStep=null;wiping=false;position=Number($('seek').value);lastTick=null;
  paint();
  if (position>=duration) setPlaying(false);
  else if (!playing) $('play').textContent='播放';
});
const rosterDialog=$('roster');
let resumeAfterRoster=false;

$('models').addEventListener('click',()=>{
  resumeAfterRoster=playing;
  setPlaying(false);
  stopRounds();
  const duringDraft=sheets[active].id==='draft' && match.draft.length>0;
  const picks=match.draft.slice(0,Number($('draft-step').value)).filter(entry=>entry.action==='pick');
  const teams=['blue','red'].map(side=>{
    const section=document.createElement('section');
    const teamName=document.createElement('h3');
    teamName.textContent=match.teams[side].name;
    section.append(teamName);
    for (const p of match.players.filter(player=>player.side===side)) {
      const row=document.createElement('div');
      row.className='roster-person';
      const img=assets.faces.byPlayer[p.playerId] || assets.faces.byFamily[p.family];
      const badge=img ? img.cloneNode() : document.createElement('span');
      if (img) badge.alt='';
      else badge.textContent=p.seat;
      const name=document.createElement('strong');
      name.textContent=p.name;
      const role=document.createElement('small');
      role.textContent=p.roleName+' · '+p.seat;
      const model=document.createElement('span');
      model.className='model-name';
      const locked=!duringDraft || picks.some(pick=>pick.side===side && (pick.seat ? pick.seat===p.seat : pick.heroId===p.heroId));
      model.textContent=locked?'选用模型 · '+(p.hero || '未记录'):'选用模型 · 待锁定';
      row.append(badge,name,role,model);
      section.append(row);
    }
    return section;
  });
  $('roster-teams').replaceChildren(...teams);
  rosterDialog.showModal();
});
rosterDialog.addEventListener('close',()=>{
  if (resumeAfterRoster) setPlaying(true);
  resumeAfterRoster=false;
});

$('full').hidden=!document.fullscreenEnabled;
$('full').addEventListener('click',async()=>{
  if (document.fullscreenElement) await document.exitFullscreen();
  else await document.documentElement.requestFullscreen();
});
document.addEventListener('fullscreenchange',()=>{$('full').textContent=document.fullscreenElement?'退出全屏':'全屏';});
document.addEventListener('visibilitychange',()=>{
  if (document.hidden) stopRounds();
  if (playing) setPlaying(true);
});
addEventListener('hashchange',()=>{if(ready) jump(selectedHash(),playing);});
reduced.addEventListener('change',()=>{if(ready) jump(active,false);});

async function picture(url) {
  const img=new Image();
  img.src=new URL(url,import.meta.url).href;
  await img.decode();
  return img;
}
async function load() {
  await Promise.all([
    document.fonts.load('40px Anton'),
    loadPlayerFaces(archive).then(faces=>{assets.faces=faces;}),
    picture('art/white-folds.png').then(img=>{assets.background=img;}),
    picture('../assets/map/terrain-rift-pro.webp').then(img=>{assets.map=img;}),
    fetch(new URL('map-points.json',import.meta.url)).then(async response=>{
      if (!response.ok) throw new Error('map-points '+response.status);
      assets.points=await response.json();
    }),
  ]);
  const chosenRound=Number(params.get('turn'));
  if (chosenRound>=1 && match.frames.some(f=>f.turn===chosenRound)) turn=chosenRound;
  setupMatch();
  for(const control of document.querySelectorAll('button:disabled,select:disabled,input:disabled')) control.disabled=false;
  ready=true;
  // Direct links stay on the chosen board for reading. The sequence plays from its normal entry.
  jump(selectedHash(),!reduced.matches && !location.hash && !params.has('turn'));
  loading.hidden=true;
}
