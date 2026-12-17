import {txt, num, line, rect, ease, portrait, roleCodes} from './board-kit.js';
import {teamLocation} from './record-data.js';

export const gameSheets = [
  ['draft', 'BP · 禁选与分路'], ['hud', '局内 HUD'], ['fight', '回合伤害'],
  ['tactics', '战术回看'], ['moment', '选手关键回合'], ['postgame', '单局赛后总览'], ['matchups', '五路对位复盘'],
  ['mvp', '本局最佳'], ['awards', '归档 MVP 榜'], ['interval', '局间演播'], ['outro', '赛果定格'],
];

const navy = '#0a1536', deep = '#101f4b', tile = '#142858', grid = '#344876';
const white = '#f3f6ff', soft = '#bdcbea', ice = '#84f1ff', cobalt = '#293ff1';
const ink = '#101b3c', slate = '#506183', pale = '#d8e2f2';
const sides = ['blue', 'red'];
const roles = Object.keys(roleCodes);
const sideInk = side => side === 'blue' ? ice : white;

function fitted(c, value, x, y, size, width, color=white, weight=650, align='left') {
  const label = String(value ?? '—');
  c.save();
  c.font = weight + ' ' + size + 'px Arial,"PingFang SC","Microsoft YaHei",sans-serif';
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.fillStyle = color;
  c.fillText(label, x, y, width);
  c.restore();
}

function roster(match, side) {
  return match.players.filter(p => p.side === side).sort((a,b) => roles.indexOf(a.role)-roles.indexOf(b.role));
}

function frameAt(view) {
  return view.match.frames.find(f => f.turn === view.turn) || view.match.highlight || view.match.frames.at(-1);
}

function archiveIndex(view) {
  return view.archive.findIndex(game => game.id === view.match.id);
}

function section(c, main, sub, dark=true) {
  rect(c,64,67,9,57,dark ? ice : cobalt);
  txt(c,main,92,117,49,dark ? white : ink,800);
  fitted(c,sub,1534,115,20,580,dark ? soft : slate,600,'right');
}

function darkPaper(c) {
  const glow = c.createLinearGradient(0,0,1600,900);
  glow.addColorStop(0,'#122c6a'); glow.addColorStop(.58,navy); glow.addColorStop(1,'#101a41');
  rect(c,0,0,1600,900,glow);
}

function lightPaper(c) {
  rect(c,0,0,1600,900,'#f1f5fd');
  c.save(); c.fillStyle='#e7edfa'; c.beginPath(); c.moveTo(1060,0); c.lineTo(1600,0);
  c.lineTo(1600,900); c.lineTo(890,900); c.closePath(); c.fill(); c.restore();
}

function roundLabel(frame) { return '第 ' + frame.turn + ' 回合'; }
function signed(value) { return value > 0 ? '+' + value : value < 0 ? '−' + Math.abs(value) : '0'; }
function ko(player) { return [player.k,player.d,player.a].join(' / '); }
function stageFraction(t, delay=0) { return ease((t-delay)/1.0); }

function footer(c, view, text, dark=true) {
  const tone=dark ? soft : slate;
  line(c,64,836,1536,836,dark ? grid : pale);
  fitted(c,view.match.title,64,869,17,700,tone,550);
  fitted(c,text,1536,869,17,660,tone,550,'right');
}

function sideNames(c, match, y) {
  teamMark(c,match.teams.blue,64,y,55,500,sideInk('blue'));
  teamMark(c,match.teams.red,1536,y,55,500,sideInk('red'),'right');
}

function teamMark(c,team,x,y,size,maxWidth,color,align='left') {
  c.save();
  c.font='400 '+size+'px Anton, "Arial Narrow", "PingFang SC", sans-serif';
  c.textBaseline='alphabetic'; c.textAlign=align; c.fillStyle=color;
  c.fillText(team.name,x,y,maxWidth);
  c.restore();
}

function draft(c, view, t) {
  const {match,assets} = view;
  darkPaper(c);
  const size=match.draft.length;
  const step=Math.max(0,Math.min(size,view.draftStep ?? size));
  const shown=match.draft.slice(0,step);
  const last=shown.at(-1);
  section(c,'禁选与分路', size ? 'DRAFT  /  '+step+' OF '+size : '首发锁定');
  sideNames(c,match,198);
  const bans=shown.filter(d=>d.action==='ban');
  sides.forEach((side, teamNo) => {
    const offset = teamNo === 0 ? 64 : 824;
    roster(match,side).forEach((player,i) => {
      const x=offset+i*144, tone=sideInk(side);
      const pickAt=shown.findIndex(d => d.action === 'pick' && d.side === side && (d.seat ? d.seat === player.seat : d.heroId === player.heroId));
      const locked=pickAt>=0 || !size;
      rect(c,x,225,137,362,tile);
      portrait(c,assets,player,x,225,137,211);
      rect(c,x,431,137,locked?6:3,locked?tone:grid);
      fitted(c,player.seat+'  /  '+roleCodes[player.role],x+10,458,16,117,tone,700);
      fitted(c,player.name,x+10,496,26,117,white,760);
      fitted(c,'选用模型',x+10,523,15,117,soft);
      fitted(c,locked?player.hero:'待锁定',x+10,554,20,117,locked?white:soft,650);
      if (pickAt>=0) fitted(c,'#'+(pickAt+1)+' 锁定',x+10,578,14,117,tone);
      if (pickAt>=0 && pickAt===step-1) {
        c.strokeStyle=tone; c.lineWidth=3; c.strokeRect(x+1.5,226.5,134,359);
      }
    });
    line(c,offset,621,offset+705,621,grid);
    txt(c,'禁用模型',offset,660,23,soft);
    const banned=bans.filter(d=>d.side===side);
    if (!banned.length) txt(c,size?'暂无禁用':'未记录禁用操作',offset,715,23,soft,500);
    banned.forEach((entry,i) => {
      const w = Math.min(245,676/banned.length);
      const x = offset + i * w;
      fitted(c,entry.hero,x,713,23,w-15,white,650);
    });
  });
  line(c,800,221,800,747,grid);
  const note=last ? match.teams[last.side].name+'  '+(last.action==='ban'?'禁用':'选择')+'  '+last.hero : size?'BP 开始':'依据对局首发名单';
  footer(c,view,note);
}

function mapPanel(c, view, frame, x, y, size, prior=null, selectedSeat=null) {
  const {assets,match} = view;
  rect(c,x,y,size,size,'#122a3c');
  if (assets.map) c.drawImage(assets.map,x,y,size,size);
  rect(c,x,y,size,size,'rgba(5,19,44,.22)');
  const points=assets.points || {};
  const coords=seat => {
    const pt=points[frame.positions[seat]];
    return pt && {x:x+size*pt.x/900, y:y+size*pt.y/900};
  };
  const groups=new Map();
  match.players.forEach(p=>{
    const id=frame.positions[p.seat];
    if (!groups.has(id)) groups.set(id,[]);
    groups.get(id).push(p);
  });
  c.save();
  c.beginPath(); c.rect(x,y,size,size); c.clip();
  groups.forEach(group=>group.forEach((p,i)=>{
    const origin=coords(p.seat);
    if (!origin) return;
    const angle=2*Math.PI*i/group.length-Math.PI/2;
    const radius=group.length<2 ? 0 : Math.max(12,group.length*4.7);
    const px=Math.max(x+14,Math.min(x+size-14,origin.x+Math.cos(angle)*radius));
    const py=Math.max(y+13,Math.min(y+size-13,origin.y+Math.sin(angle)*radius));
    if (prior && prior.positions[p.seat] !== frame.positions[p.seat]) {
      const point = points[prior.positions[p.seat]];
      if (point) {
        c.save();c.setLineDash([5,5]);line(c,x+size*point.x/900,y+size*point.y/900,origin.x,origin.y,sideInk(p.side),2);c.restore();
      }
    }
    if (radius) line(c,origin.x,origin.y,px,py,'#d2d9ed',1);
    if (selectedSeat===p.seat) {
      c.lineWidth=3; c.strokeStyle='#fff';
      c.strokeRect(px-16,py-14,33,28);
    }
    rect(c,px-13,py-11,27,22,p.side==='blue'?'#075d92':'#d9d7ff');
    fitted(c,p.seat,px,py+6,14,25,p.side==='blue'?white:navy,800,'center');
  }));
  c.restore();
}

function hud(c, view) {
  const f=frameAt(view), {match,assets}=view;
  darkPaper(c);
  section(c,'局内 HUD',roundLabel(f) + '  /  战局快照');
  sideNames(c,match,203);
  num(c,f.kills[0],690,205,54,ice,'center'); num(c,f.kills[1],910,205,54,white,'center');
  txt(c,'击杀',800,198,21,soft,650,'center');
  mapPanel(c,view,f,519,229,562);
  sides.forEach((side,no)=>{
    const x=no ? 1100 : 64;
    roster(match,side).forEach((p,i)=>{
      const y=229+i*111, stat=f.stats[p.seat];
      const tone=sideInk(side);
      rect(c,x,y,435,103,deep);
      portrait(c,assets,p,x+5,y+5,83,86);
      fitted(c,p.seat+'  '+p.roleName,x+104,y+23,15,83,tone,700);
      fitted(c,p.name,x+193,y+24,21,150,white,730);
      fitted(c,'选用模型  '+p.hero,x+104,y+54,17,210,soft,600);
      fitted(c,'LV '+stat.level,x+419,y+25,18,74,tone,700,'right');
      fitted(c,ko(stat),x+419,y+55,18,108,soft,600,'right');
      rect(c,x+104,y+73,243,6,grid);
      rect(c,x+104,y+73,243*Math.max(0,Math.min(100,f.hp[p.seat]))/100,6,tone);
      fitted(c,Math.round(f.hp[p.seat])+'%',x+419,y+84,15,61,soft,600,'right');
      const equipment=stat.items.length ? stat.items.join(' · ') : '空装备栏';
      fitted(c,equipment,x+104,y+99,13,311,soft,500);
    });
    fitted(c,'团队净值  '+ (no ? f.redGold : f.blueGold).toLocaleString('en-US'),no?1535:64,812,20,435,sideInk(side),650,no?'right':'left');
  });
  footer(c,view,'地图标号对应两侧席位');
}

function damageRows(c,view,amount,t,box,dark) {
  const {match,assets}=view, {x,y,w,h}=box;
  const blue=roster(match,'blue'), red=roster(match,'red');
  const values=match.players.map(p=>amount(p));
  const max=Math.max(1,...values);
  const center=x+w/2;
  const rowH=h/5;
  const face=Math.min(54,rowH-10);
  const barWidth=Math.min(225,w*.22);
  const leftEdge=x+face+13, rightEdge=x+w-face-13;
  const strong = dark ? white : ink, dim=dark?soft:slate;
  for (let i=0;i<5;i++) {
    const top=y+i*rowH;
    [blue[i],red[i]].forEach((p,no)=>{
      const val=amount(p);
      const rank=1+values.filter(v=>v>val).length;
      const artX=no?x+w-face:x;
      portrait(c,assets,p,artX,top+2,face,face);
      const edge=no?rightEdge:leftEdge, align=no?'right':'left';
      const fill=stageFraction(t,.10+i*.07);
      const tone=dark ? sideInk(p.side) : (no ? '#65759f' : cobalt);
      const numeric=Math.round(val*fill).toLocaleString('en-US');
      fitted(c,val>0 ? numeric+'  #'+rank : '0',edge,top+22,23,barWidth,strong,750,align);
      const wide=w>1050;
      const nameX=no?edge-barWidth-15:edge+barWidth+15;
      const nameWidth=wide?w*.18:Math.max(65,w/2-face-barWidth-77);
      fitted(c,p.name,nameX,top+21,wide?24:16,nameWidth,strong,710,align);
      fitted(c,'模型 '+(wide?p.hero:p.short),nameX,top+(wide?49:40),wide?18:14,nameWidth,dim,550,align);
      rect(c,no?edge-barWidth:edge,top+31,barWidth,9,dark?grid:pale);
      const length=barWidth*val/max*fill;
      rect(c,no?edge-length:edge,top+31,length,9,tone);
    });
    fitted(c,roleCodes[blue[i].role],center,top+29,15,68,dim,700,'center');
    line(c,x,top+rowH-5,x+w,top+rowH-5,dark?grid:pale);
  }
}

function fight(c,view,t) {
  const f=frameAt(view), {match}=view;
  lightPaper(c);
  section(c,'回合交锋',roundLabel(f)+'  /  对选手伤害',false);
  const total=side=>roster(match,side).reduce((sum,p)=>sum+(f.damage[p.seat]||0),0);
  rect(c,64,169,715,132,cobalt);rect(c,821,169,715,132,deep);
  sides.forEach((side,no)=>{
    const x=no?1511:88, align=no?'right':'left';
    teamMark(c,match.teams[side],x,220,44,560,white,align);
    num(c,Math.round(total(side)*stageFraction(t)),x,281,51,white,align);
    fitted(c,'本回合总伤害',no?846:755,269,19,220,white,550,no?'left':'right');
  });
  damageRows(c,view,p=>f.damage[p.seat] || 0,t,{x:86,y:340,w:1428,h:422},false);
  footer(c,view,'回合内排名  /  10 位选手',false);
}

function eventColor(type) {
  return ['death','kill','structure_down','objective'].includes(type) ? ice : soft;
}

function tactics(c,view,t) {
  const {match}=view, f=frameAt(view);
  const prior=match.frames[match.frames.indexOf(f)-1];
  darkPaper(c);
  section(c,'战术回看','TACTICAL REPLAY  /  '+roundLabel(f));
  mapPanel(c,view,f,64,163,632,prior);
  const x=748;
  txt(c,'回合事件',x,207,34,white,750);
  num(c,'R'+String(f.turn).padStart(2,'0'),1536,207,43,ice,'right');
  line(c,x,232,1536,232,grid,2);
  const events=f.events;
  if (!events.length) txt(c,'本回合未记录关键事件',x,342,30,soft);
  const shown=events.slice(0,6);
  shown.forEach((e,i)=>{
    const y=270+i*72;
    rect(c,x,y+11,10,10,eventColor(e.type));
    fitted(c,e.text,x+31,y+23,25,746,white,650);
    const actor=match.players.find(player=>player.seat===e.seat);
    const notes=[];
    if (actor) notes.push(actor.name+' · 选用模型 '+actor.hero);
    if (e.place) notes.push(e.place);
    if (e.assists?.length) notes.push('助攻 '+e.assists.join(' / '));
    if (notes.length) fitted(c,notes.join('   |   '),x+31,y+46,17,740,soft,550);
    line(c,x,y+57,1536,y+57,grid);
  });
  const kills=prior ? f.kills.map((k,i)=>k-prior.kills[i]) : f.kills;
  fitted(c,match.teams.blue.name+' / '+match.teams.red.name+'  击杀',x,741,20,330,soft);
  num(c,kills.join(' : '),x,799,58,ice);
  const gap=f.blueGold-f.redGold;
  fitted(c,match.teams.blue.name+' 回合末净值差',1518,741,20,265,soft,600,'right');
  num(c,signed(Math.round(gap*stageFraction(t))),1518,799,58,white,'right');
  footer(c,view,'虚线连接相邻回合站位');
}

function graph(c, frames, box, t, marker=null) {
  const {x,y,w,h}=box;
  const vals=frames.map(f=>f.blueGold-f.redGold);
  const low=Math.min(0,...vals), high=Math.max(0,...vals);
  const pad=Math.max(1,(high-low)*.10);
  const at=(v)=>y+((high+pad-v)/(high-low+2*pad))*h;
  const first=frames[0].turn,last=frames.at(-1).turn;
  const xx=(f)=>x+w*(f.turn-first)/Math.max(1,last-first);
  const count=frames.length;
  const zero=at(0);
  [0,.5,1].forEach(r=>line(c,x+w*r,y,x+w*r,y+h,grid));
  line(c,x,zero,x+w,zero,'#879cc7');
  c.save(); c.beginPath(); c.rect(x-2,y-2,(w+5)*stageFraction(t,.55),h+4);c.clip();
  c.beginPath(); c.moveTo(x,zero);
  frames.forEach((f,i)=>c.lineTo(xx(f),at(vals[i])));
  c.lineTo(xx(frames[count-1]),zero);c.closePath();
  c.fillStyle='rgba(84,216,255,.16)';c.fill();
  c.beginPath(); frames.forEach((f,i)=>i ? c.lineTo(xx(f),at(vals[i])) : c.moveTo(xx(f),at(vals[i])));
  c.lineWidth=3;c.strokeStyle=ice;c.stroke();c.restore();
  if (marker) {
    const markX=xx(marker),markY=at(marker.blueGold-marker.redGold);
    c.save(); c.setLineDash([4,4]); line(c,markX,y,markX,y+h,white,1.7); c.restore();
    rect(c,markX-4,markY-4,8,8,white);
    const labelX=Math.max(x+68,Math.min(x+w-68,markX));
    fitted(c,'R'+marker.turn,labelX,y+h+22,17,80,ice,750,'center');
  }
  fitted(c,'R'+first,x,y+h+21,15,57,soft);
  fitted(c,'R'+last,x+w,y+h+21,15,57,soft,550,'right');
}

function moment(c,view,t) {
  const {match,assets}=view, frame=frameAt(view);
  const p=match.players.find(player=>player.seat===view.focusSeat) || match.mvp || match.players[0];
  const prior=match.frames[match.frames.indexOf(frame)-1];
  const point=assets.points?.[frame.positions[p.seat]];
  const location=point ? teamLocation(point.name,match.teams) : frame.positions[p.seat];
  const hit=frame.damage[p.seat], values=Object.values(frame.damage);
  const hitRank=1+values.filter(value=>value>hit).length;
  const gives=frame.events.filter(e=>e.seat===p.seat || e.target===p.seat || e.assists?.includes(p.seat));
  darkPaper(c);
  section(c,'选手关键回合',roundLabel(frame)+'  /  '+match.teams[p.side].name);
  rect(c,64,161,482,644,cobalt);
  portrait(c,assets,p,64,161,482,475);
  rect(c,64,627,482,178,deep);
  fitted(c,p.seat+'  /  '+p.roleName,87,668,20,434,ice,700);
  fitted(c,p.name,87,727,51,434,white,800);
  fitted(c,'选用模型  '+p.hero,88,775,24,431,soft);
  const rightX=570;
  rect(c,rightX,161,966,394,deep);
  fitted(c,'回合末站位',594,204,27,230,white,740);
  fitted(c,p.seat+'  ·  '+location,1511,203,22,590,ice,650,'right');
  mapPanel(c,view,frame,594,227,304,prior,p.seat);
  const ex=931;
  fitted(c,'本回合个人伤害',ex,261,20,450,soft);
  num(c,Math.round(hit*stageFraction(t)).toLocaleString('en-US'),ex,323,56,ice);
  if (hit>0) fitted(c,'#'+hitRank,ex+245,318,32,125,white,740);
  line(c,ex,343,1508,343,grid);
  fitted(c,gives.length?'参与事件':'个人回合结算',ex,377,20,548,soft);
  if (gives.length) {
    gives.slice(0,3).forEach((event,i)=>{
      const role=event.assists?.includes(p.seat) ? '助攻' : event.target===p.seat ? '阵亡' : event.type==='kill' ? '击杀' : '参与';
      fitted(c,role,ex,417+i*44,18,58,ice,600);
      fitted(c,event.text,ex+65,417+i*44,23,515,white,700);
    });
  } else {
    fitted(c,'K / D / A  '+ko(frame.stats[p.seat]),ex,425,25,577,white,700);
    const worth=frame.stats[p.seat].gold;
    fitted(c,'个人净值  '+worth.toLocaleString('en-US'),ex,479,25,577,white,700);
  }
  rect(c,rightX,573,966,232,deep);
  const diff=frame.blueGold-frame.redGold;
  fitted(c,match.teams.blue.name+' 经济差',594,619,25,395,white,730);
  fitted(c,'R'+frame.turn+'   '+signed(diff),1508,616,25,438,ice,740,'right');
  graph(c,match.frames,{x:600,y:646,w:903,h:116},t,frame);
  footer(c,view,'十人同回合伤害排名 · 经济曲线标记当前回合');
}

function postgame(c,view,t) {
  const {match}=view,{teams,frames}=match;
  darkPaper(c);
  rect(c,35,30,1530,141,navy);
  for (const [index,side] of sides.entries()) {
    const right=index===1, x=right?1537:63;
    teamMark(c,teams[side],x,118,70,237,sideInk(side),right?'right':'left');
    const win=match.winner===side, tag=win?'胜利':match.winner==='draw'?'平局':'落败';
    const tagX=right?1190:324;
    rect(c,tagX,72,86,42,win?ice:tile);
    fitted(c,tag,tagX+43,101,22,75,win?navy:soft,750,'center');
  }
  num(c,teams.blue.kills,582,125,82,white,'center');num(c,teams.red.kills,1018,125,82,white,'center');
  line(c,685,53,685,149,grid);line(c,915,53,915,149,grid);
  num(c,match.turns,800,109,66,white,'center');txt(c,'回合',800,143,19,soft,600,'center');
  rect(c,35,180,1530,35,cobalt);txt(c,'本局结算',800,204,19,white,700,'center');
  rect(c,35,225,673,581,deep);rect(c,718,225,847,367,deep);rect(c,718,602,847,204,deep);
  const details=[
    ['团队净值', side=>teams[side].gold],
    ['摧毁防御塔',side=>teams[side].towers],
    ['中立目标',side=>teams[side].objectives],
    ['对选手伤害',side=>roster(match,side).reduce((sum,p)=>sum+p.damage,0)],
    ['团队助攻',side=>roster(match,side).reduce((sum,p)=>sum+p.a,0)],
  ];
  details.forEach(([label,value],i)=>{
    const y=310+i*105;
    txt(c,label,371,y,21,soft,650,'center');
    num(c,Math.round(value('blue')*stageFraction(t,.15+i*.09)).toLocaleString('en-US'),151,y+5,40,ice,'center');
    num(c,Math.round(value('red')*stageFraction(t,.15+i*.09)).toLocaleString('en-US'),593,y+5,40,white,'center');
    line(c,73,y+37,670,y+37,grid);
  });
  txt(c,'五路选手伤害',754,264,24,white,700);
  damageRows(c,view,p=>p.damage,t,{x:754,y:284,w:776,h:295},true);
  txt(c,teams.blue.name+' 经济差',754,637,23,white,700);
  num(c,signed(teams.blue.gold-teams.red.gold),1530,641,32,ice,'right');
  graph(c,frames,{x:756,y:662,w:770,h:102},t);
  footer(c,view,'净值 = 持有金币 + 装备价值');
}

function matchups(c,view,t) {
  const {match,assets}=view;
  const blue=roster(match,'blue'), red=roster(match,'red');
  lightPaper(c);
  section(c,'五路对位', 'LANE MATCHUPS  /  终局',false);
  rect(c,64,162,645,67,cobalt); rect(c,891,162,645,67,deep);
  teamMark(c,match.teams.blue,85,212,46,368,white);
  teamMark(c,match.teams.red,1515,212,46,368,white,'right');
  fitted(c,'伤害 / 全场排名',685,201,17,240,white,600,'right');
  fitted(c,'伤害 / 全场排名',915,201,17,240,white,600);
  fitted(c,match.teams.blue.name+' 净值差',800,200,18,167,slate,700,'center');
  blue.forEach((p,i)=>{
    const other=red[i], y=255+i*108;
    [p,other].forEach((player,no)=>{
      const faceX=no?1450:64, align=no?'right':'left', anchor=no?1435:165;
      portrait(c,assets,player,faceX,y,85,82);
      fitted(c,player.name,anchor,y+31,29,258,ink,750,align);
      fitted(c,'选用模型  '+player.hero,anchor,y+66,18,265,slate,550,align);
      const val=Math.round(player.damage*stageFraction(t,.14+i*.08)).toLocaleString('en-US');
      fitted(c,val+'  #'+player.rank,no?910:688,y+50,26,230,no?slate:cobalt,750,no?'left':'right');
    });
    fitted(c,roleCodes[p.role]+' / '+p.roleName,800,y+22,16,120,slate,650,'center');
    const gap = p.gold-other.gold;
    num(c,signed(gap),800,y+66,38,gap>=0?cobalt:slate,'center');
    line(c,64,y+95,1536,y+95,pale);
  });
  footer(c,view,'排名按本局十人对选手伤害计算',false);
}

function drawScorecard(c,view,title,verdict) {
  const {match,assets}=view;
  darkPaper(c);
  section(c,title,'FINAL RESULT  /  '+match.turns+' 回合');
  fitted(c,verdict,800,216,53,1460,white,800,'center');
  sides.forEach((side,no)=>{
    const x=no ? 826 : 64;
    const team=match.teams[side];
    rect(c,x,259,710,69,deep);
    fitted(c,team.name,x+18,303,31,395,white,780);
    fitted(c,'击杀 '+team.kills+'   ·   净值 '+team.gold.toLocaleString('en-US'),x+691,301,20,320,soft,600,'right');
    fitted(c,'选手 / 选用模型',x+76,365,17,344,soft);
    fitted(c,'K / D / A',x+493,365,17,130,soft,650,'center');
    fitted(c,'对选手伤害',x+691,365,17,143,soft,650,'right');
    roster(match,side).forEach((player,i)=>{
      const y=384+i*81;
      portrait(c,assets,player,x+4,y,56,58);
      fitted(c,player.seat+'  '+player.name,x+76,y+22,22,328,white,710);
      fitted(c,player.hero,x+76,y+49,17,328,soft,550);
      fitted(c,ko(player),x+493,y+37,22,137,white,700,'center');
      fitted(c,player.damage.toLocaleString('en-US')+'  #'+player.rank,x+691,y+37,22,149,white,710,'right');
      line(c,x,y+67,x+710,y+67,grid);
    });
  });
  footer(c,view,'终局数据  /  10 个席位');
}

function mvp(c,view,t) {
  const {match,assets}=view, p=match.mvp;
  if (match.winner==='draw' || !p) {
    drawScorecard(c,view,'本局最佳',match.winner==='draw'?'平局 · 本局未评选 MVP':'本局未评选 MVP');
    return;
  }
  darkPaper(c);
  rect(c,0,0,663,900,cobalt);
  c.save();c.beginPath();c.moveTo(0,0);c.lineTo(705,0);c.lineTo(594,900);c.lineTo(0,900);c.closePath();c.clip();
  rect(c,0,0,705,900,'#2e47ee');
  portrait(c,assets,p,0,48,682,788); c.restore();
  rect(c,51,680,479,123,navy);
  fitted(c,p.name,72,729,36,438,white,800);
  fitted(c,match.teams[p.side].name+'  /  '+p.roleName,73,776,22,405,ice,600);
  txt(c,'本局最佳',743,148,43,white,750);
  num(c,'MVP',730,365,179,ice);
  fitted(c,'选用模型',744,398,18,365,soft,650);
  fitted(c,p.hero,744,444,39,785,white,750);
  line(c,743,469,1536,469,grid);
  const stats=[['K / D / A',ko(p)],['赛后评分',Number(p.rating).toFixed(1)],
    ['对选手伤害',p.damage.toLocaleString('en-US')+'  #'+p.rank],['终局净值',p.gold.toLocaleString('en-US')]];
  stats.forEach(([label,value],i)=>{
    const x=743+i%2*400,y=519+Math.floor(i/2)*128;
    fitted(c,label,x,y,21,366,soft);
    c.save();c.globalAlpha*=stageFraction(t,.12+i*.12);
    num(c,value,x,y+62,51,white);
    c.restore();
  });
  footer(c,view,'按项目赛后评分选出胜方最佳');
}

function awards(c,view) {
  const {match,archive,assets}=view;
  const matches=archive.filter(game=>game.date<match.date || (game.date===match.date && archive.indexOf(game)<=archive.indexOf(match)));
  const scorecard=new Map();
  for (const game of matches) {
    for (const player of game.players) {
      if (!scorecard.has(player.playerId)) scorecard.set(player.playerId,{player,games:0,rating:0,awards:0});
      const record=scorecard.get(player.playerId);
      record.games++;
      record.rating+=player.rating;
      if (game.winner!=='draw' && game.mvp?.seat===player.seat) {
        record.awards++;
        record.player=player;
      }
    }
  }
  const order=[...scorecard.values()].filter(entry=>entry.awards>0).sort((a,b)=>
    b.awards-a.awards || b.rating/b.games-a.rating/a.games || a.player.name.localeCompare(b.player.name));
  lightPaper(c);
  section(c,'归档 MVP 榜','截至本局  /  '+matches.length+' 份完整回放',false);
  const first=order[0];
  if (!first) {
    fitted(c,'暂无单局 MVP 获奖记录',800,448,55,1400,ink,750,'center');
    fitted(c,'已完成 '+matches.length+' 场',800,522,28,740,slate,600,'center');
    footer(c,view,'平局未评选单局 MVP',false);
    return;
  }
  rect(c,64,160,563,642,cobalt);
  portrait(c,assets,first.player,64,160,563,501);
  rect(c,64,642,563,160,deep);
  fitted(c,first.player.name,88,696,44,510,white,800);
  fitted(c,'最近获奖时选用模型  '+first.player.hero,90,735,20,510,soft,650);
  fitted(c,'单局 MVP   × '+first.awards,90,777,28,510,ice,700);
  const x=669;
  fitted(c,'获奖选手',x,204,29,370,ink,760);
  fitted(c,'出场席次',1140,200,19,95,slate,600,'right');
  fitted(c,'平均评分',1334,200,19,135,slate,600,'right');
  fitted(c,'MVP 次数',1527,200,19,150,slate,600,'right');
  line(c,x,226,1536,226,ink,2);
  order.slice(0,5).forEach((entry,i)=>{
    const y=278+i*84;
    const rank=1+order.filter(candidate=>candidate.awards>entry.awards).length;
    num(c,'#'+rank,x,y,34,cobalt);
    fitted(c,entry.player.name,x+86,y-7,25,267,ink,740);
    fitted(c,'最近获奖选用  '+entry.player.hero,x+86,y+15,15,262,slate,550);
    num(c,entry.games,1140,y,34,slate,'right');
    num(c,(entry.rating/entry.games).toFixed(1),1334,y,34,slate,'right');
    num(c,entry.awards,1527,y,40,cobalt,'right');
    line(c,x,y+22,1536,y+22,pale);
  });
  fitted(c,'近期单局 MVP',x,706,20,500,slate);
  const winners=matches.filter(game=>game.winner!=='draw' && game.mvp).slice(-3);
  winners.forEach((game,i)=>{
    const at=x+i*285;
    fitted(c,game.date.slice(5,10).replace('-','.')+'  ·  '+game.mvp.seat,at,752,17,263,slate,650);
    fitted(c,game.mvp.name+'  /  '+game.mvp.short,at,787,22,263,ink,700);
  });
  footer(c,view,'按单局 MVP 次数排名 · 评分取出场均值',false);
}

function interval(c,view) {
  const {match,archive}=view;
  const next=archive[archiveIndex(view)+1];
  lightPaper(c);
  section(c,'局间演播','MATCH DESK',false);
  rect(c,64,163,933,601,deep);
  txt(c,'本局结束',100,224,28,ice,700);
  const left=match.teams.blue,right=match.teams.red;
  teamMark(c,left,109,344,84,360,ice);
  teamMark(c,right,952,344,84,360,white,'right');
  num(c,left.kills,251,539,144,match.winner==='blue'?ice:white,'center');
  num(c,':',530,510,86,soft,'center');
  num(c,right.kills,806,539,144,match.winner==='red'?ice:white,'center');
  fitted(c,'终局击杀',530,607,24,315,soft,650,'center');
  line(c,100,659,958,659,grid);
  fitted(c,match.winner==='draw'?'平局':match.teams[match.winner].name+' 获胜',106,720,30,490,white,750);
  fitted(c,'第 '+match.turns+' 回合',954,718,22,260,soft,600,'right');
  rect(c,1024,163,512,601,'#e3eafa');
  rect(c,1024,163,512,8,cobalt);
  fitted(c,next?'下一场对局':'本场回放',1054,232,31,452,ink,750);
  const target=next||match;
  fitted(c,'v'+target.version+'  /  '+target.sourceType,1054,311,25,450,cobalt,700);
  fitted(c,(target.date || '').slice(0,10),1054,363,22,450,slate,550);
  line(c,1054,410,1504,410,'#bac7dd');
  teamMark(c,target.teams.blue,1054,568,68,189,cobalt);
  num(c,'VS',1278,561,34,slate,'center');
  teamMark(c,target.teams.red,1504,568,68,189,ink,'right');
  footer(c,view,match.sourceType,false);
}

function outro(c,view,t) {
  const {match,assets}=view;
  const winner=match.winner;
  if (winner==='draw') {
    drawScorecard(c,view,'赛果定格','双方平局');
    return;
  }
  darkPaper(c);
  section(c,'胜方定格','FINAL RESULT');
  const players=roster(match,winner);
  players.forEach((player,i)=>{
    const x=64+i*296;
    rect(c,x,165,288,479,tile);
    portrait(c,assets,player,x,165,288,366);
    rect(c,x,530,288,6,ice);
    fitted(c,player.name,x+16,581,26,192,white,760);
    fitted(c,'选用模型  '+player.hero,x+16,621,18,255,soft,550);
    fitted(c,roleCodes[player.role],x+267,576,14,55,ice,700,'right');
  });
  teamMark(c,match.teams[winner],64,765,102,714,white);
  c.save(); c.globalAlpha*=stageFraction(t,.5);
  num(c,'VICTORY',1535,765,97,ice,'right'); c.restore();
  const {blue,red}=match.teams;
  footer(c,view,match.turns+' 回合  /  击杀  '+blue.name+' '+blue.kills+' : '+red.kills+' '+red.name);
}

const scenes = {draft,hud,fight,tactics,moment,postgame,matchups,mvp,awards,interval,outro};
export function drawGameSheet(c,id,view,t) {
  c.save();
  scenes[id](c,view,t);
  c.restore();
}
