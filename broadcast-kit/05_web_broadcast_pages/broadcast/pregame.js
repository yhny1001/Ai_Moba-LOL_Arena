import { BLUE, INK, GRAY, txt, num, rect, line, ease, portrait, roleCodes } from './board-kit.js';
import { priorGames, priorMeetings } from './record-data.js';
import { scrimsFor } from './scrims.js';

export const pregameSheets = [
  ['schedule', '对阵与赛程'], ['journey', '阵容历程'], ['form', '训练赛'], ['history', '双方历史交锋'],
  ['lineup', '五路首发阵容'], ['profile', '选手档案'], ['player', '焦点对位'],
  ['pool', '选手模型池'], ['impact', '同模型使用效果'], ['strategy', '基石战术效果'], ['ranking', '赛前伤害纪录'],
  ['records', '赛前纪录墙'], ['scout', '五路攻势对比'], ['prediction', '赛前胜方预测'],
];

const NAVY = '#152b69', FROST = '#eef2ff', RULE = '#c4cbdf', WHITE = '#fff';
const SIDES = ['blue', 'red'];
const ROLES = ['top', 'jungle', 'mid', 'adc', 'support'];
const roleLabels = {top:'上单', jungle:'打野', mid:'中单', adc:'射手', support:'辅助'};
const calls = {};

function label(c, value, x, y, size, maxWidth, color=INK, weight=650, align='left') {
  c.save();
  c.fillStyle = color;
  c.textAlign = align;
  c.textBaseline = 'alphabetic';
  c.font = weight + ' ' + size + "px Arial, 'PingFang SC', 'Microsoft YaHei', sans-serif";
  c.fillText(String(value), x, y, maxWidth);
  c.restore();
}

function heading(c, name, context) {
  rect(c,72,85,12,70,BLUE);
  txt(c,name,105,145,59,INK,760);
  label(c,context,1525,141,23,690,GRAY,600,'right');
  line(c,72,179,1528,179,INK,2);
}

function showNumber(c, value, x, y, size, color=INK, align='left', maxWidth=280) {
  c.save();
  c.fillStyle=color;
  c.textAlign=align;
  c.textBaseline='alphabetic';
  c.font='400 '+size+'px Anton, Arial, sans-serif';
  c.fillText(String(value),x,y,maxWidth);
  c.restore();
}

function caption(c,text,x,y,width=540) {
  label(c,text,x,y,21,width,GRAY,500);
}

function dateLabel(game) {
  return String(game.date).slice(0,10).replaceAll('-','.');
}

function teamColor(side) { return side==='blue' ? BLUE : NAVY; }

function selectTeamSide(game, reference, targetSide) {
  const key=reference.teams[targetSide].roster;
  const sides=SIDES.filter(side=>game.teams[side].roster===key);
  // Identical five-player IDs on both sides require the original side to disambiguate.
  return sides.includes(targetSide) ? targetSide : sides[0];
}

function previousLineups(games,game,side) {
  return games.map(other=>({game:other, side:selectTeamSide(other,game,side)}))
    .filter(entry=>entry.side);
}

function appearances(games,selected,key) {
  return games.flatMap(game=>game.players.filter(p=>p[key]===selected[key])
    .map(player=>({game,player})));
}

function record(samples) {
  let kills=0, deaths=0, assists=0, damage=0, turns=0, teamKills=0, wins=0;
  for(const {game,player} of samples) {
    kills+=player.k; deaths+=player.d; assists+=player.a;
    damage+=player.damage; turns+=game.turns;
    teamKills+=game.teams[player.side].kills;
    if(player.side===game.winner) wins++;
  }
  return {
    count:samples.length,wins,kills,deaths,assists,damage,turns,
    kda:samples.length ? ((kills+assists)/Math.max(1,deaths)).toFixed(1) : '—',
    pace:turns ? String(Math.round(damage/turns)) : '—',
    kp:teamKills ? Math.round((kills+assists)*100/teamKills)+'%' : '—',
    winrate:samples.length ? Math.round(wins*100/samples.length)+'%' : '—',
  };
}

function focus(view) {
  return view.match.players.find(p=>p.seat===view.focusSeat) || view.match.players[2];
}

function teamWord(c,game,side,x,y,size,width,align='left',color=teamColor(side)) {
  label(c,game.teams[side].name,x,y,size,width,color,800,align);
}

function stamp(c,x,y,text,width=82,color=BLUE) {
  rect(c,x,y,width,35,color);
  txt(c,text,x+width/2,y+25,18,WHITE,700,'center');
}

function stat(c,x,y,title,value,width,color=BLUE) {
  caption(c,title,x,y,width);
  showNumber(c,value,x,y+76,64,color,'left',width);
}

function empty(c,text,x,y,width) {
  line(c,x,y-48,x+width,y-48,RULE);
  label(c,text,x,y,27,width,GRAY,500);
}

function face(c,view,player,x,y,w,h) {
  rect(c,x,y,w,h,player.side==='blue'?'#dce5ff':'#e1e4f4');
  portrait(c,view.assets,player,x,y,w,h);
}

function modelName(player) { return player.hero?.trim() || '未记录选用模型'; }

function modelLabel(c,player,x,y,width,size=23,color=INK) {
  const name=modelName(player);
  c.save();
  c.font='600 '+size+'px Arial, "PingFang SC", "Microsoft YaHei", sans-serif';
  let split=name.length;
  while(split>1 && c.measureText(name.slice(0,split)).width>width)split--;
  if(split<name.length) {
    const wordEnd=name.lastIndexOf(' ',split);
    if(wordEnd>0)split=wordEnd;
  }
  c.restore();
  label(c,name.slice(0,split),x,y,size,width,color,600);
  const rest=name.slice(split).trim();
  if(rest)label(c,rest,x,y+size+2,size,width,color,600);
}

calls.schedule = (c,view,t) => {
  const {match,archive}=view;
  const index=archive.findIndex(game=>game.id===match.id);
  heading(c,'对阵与赛程',dateLabel(match)+'  /  规则 '+match.version);
  const top=222, height=364;
  rect(c,72,top,722,height,BLUE); rect(c,806,top,722,height,NAVY);
  for(const [i,side] of SIDES.entries()) {
    const x=i?837:103;
    showNumber(c,match.teams[side].name,x,394,123,WHITE,'left',605);
    const lineups=match.players.filter(p=>p.side===side).sort((a,b)=>ROLES.indexOf(a.role)-ROLES.indexOf(b.role));
    lineups.forEach((p,j)=>{
      face(c,view,p,x+j*110,456,91,88);
      label(c,p.name,x+j*110+45,570,20,100,WHITE,650,'center');
    });
  }
  rect(c,744,334,112,58,WHITE);
  num(c,'VS',800,380,41,BLUE,'center');
  const first=Math.max(0,Math.min(index-1,archive.length-4));
  const visible=archive.slice(first,first+4);
  const width=1456/visible.length;
  visible.forEach((game,i)=>{
    const x=72+i*width;
    const active=game.id===match.id;
    line(c,x,653,x+width-16,653,active?BLUE:RULE,active?5:2);
    txt(c,'G'+String(archive.indexOf(game)+1).padStart(2,'0')+'   /   '+(active?'当前对局':'归档对局'),x,694,20,active?BLUE:GRAY,650);
    label(c,game.sourceType+'  ·  '+game.turns+' 回合',x,742,26,width-28,INK,700);
    caption(c,dateLabel(game)+'  /  v'+game.version,x,784,width-28);
  });
};

calls.journey = (c,view,t) => {
  const g=view.match, before=priorGames(g);
  heading(c,'阵容历程','五人首发  /  按归档时间');
  SIDES.forEach((side,i)=>{
    const top=223+i*298, col=teamColor(side);
    line(c,72,top+264,1528,top+264,RULE);
    rect(c,72,top,265,240,col);
    teamWord(c,g,side,89,top+86,49,228,'left',WHITE);
    g.players.filter(player=>player.side===side).forEach((player,k)=>face(c,view,player,88+k*47,top+125,44,47));
    const prior=previousLineups(before,g,side);
    label(c,prior.length+' 次历史出场',89,top+216,23,228,WHITE,600);
    const path=[...prior,{game:g,side}];
    const start=376, width=1150/path.length;
    line(c,start,top+96,start+(path.length-1)*width,top+96,RULE,3);
    line(c,start,top+96,start+(path.length-1)*width*ease(t/1.2),top+96,col,3);
    path.forEach(({game,side:actual},j)=>{
      const x=start+j*width, current=game===g, tone=current?col:INK;
      const opponent=actual==='blue'?'red':'blue';
      label(c,dateLabel(game),x,top+57,23,width-15,GRAY,600);
      rect(c,x,top+87,18,18,tone);
      label(c,'对 '+game.teams[opponent].name,x,top+146,25,width-15);
      const result=game.winner==='draw'?'平':game.winner===actual?'胜':'负';
      label(c,(current?'本场':result)+'   /   v'+game.version,x,top+196,24,width-15,tone,700);
    });
  });
};

calls.form = (c,view,t) => {
  const {match}=view, games=scrimsFor(match);
  heading(c,'训练赛',games.length ? 'v1.5 离线训练赛  /  共 '+games.length+' 局' : '五人首发阵容');
  if(!games.length) {empty(c,'暂无这两套首发的训练赛记录',72,468,1456);return;}
  const wins=SIDES.map(side=>games.filter(game=>game.winner===side).length);
  const draws=games.length-wins[0]-wins[1];
  const progress=ease(t/.8);
  SIDES.forEach((side,i)=>{
    const x=i?806:72, width=722, edge=i?x+width-32:x+32, align=i?'right':'left';
    rect(c,x,215,width,236,teamColor(side));
    showNumber(c,match.teams[side].name,edge,383,106,WHITE,align,326);
    const valueX=i?x+42:x+width-42;
    label(c,'胜场',valueX,265,24,150,'#e5edff',600,i?'left':'right');
    showNumber(c,Math.round(wins[i]*progress),valueX,413,141,WHITE,i?'left':'right');
  });
  const bar=1456;
  rect(c,72,465,bar,10,RULE);
  const left=bar*wins[0]/games.length*progress, right=bar*wins[1]/games.length*progress;
  rect(c,72,465,left,10,BLUE);rect(c,1528-right,465,right,10,NAVY);
  label(c,'逐局赛果',72,542,31,360,INK,750);
  label(c,'击杀  /  '+match.teams.blue.name+' : '+match.teams.red.name+(draws?'  /  '+draws+' 平':''),1528,540,22,770,GRAY,550,'right');
  const across=Math.ceil(games.length/2), cellWidth=(1456-(across-1)*12)/across;
  games.forEach((game,index)=>{
    const x=72+(index%across)*(cellWidth+12), y=563+Math.floor(index/across)*119;
    rect(c,x,y,cellWidth,102,FROST);
    const winner=match.teams[game.winner], tone=winner?teamColor(game.winner):GRAY;
    rect(c,x,y,cellWidth,4,tone);
    label(c,'G'+String(game.number).padStart(2,'0'),x+13,y+35,20,78,GRAY,700);
    label(c,winner?winner.name+' 胜':'平局',x+cellWidth-13,y+35,22,cellWidth-80,tone,750,'right');
    showNumber(c,game.kills.blue+' : '+game.kills.red,x+13,y+84,35,INK,'left',cellWidth-28);
  });
};

calls.history = (c,view,t) => {
  const {match}=view, prior=priorMeetings(match);
  heading(c,'历史交锋','比赛归档  /  本场之前 '+prior.length+' 局');
  const blueWins=prior.filter(game=>selectTeamSide(game,match,'blue')===game.winner).length;
  const draws=prior.filter(game=>game.winner==='draw').length;
  const redWins=prior.length-blueWins-draws;
  const progress=ease((t-.12)/.9);
  teamWord(c,match,'blue',72,318,63,500);
  teamWord(c,match,'red',1528,318,63,500,'right');
  showNumber(c,Math.round(progress*blueWins),690,407,170,BLUE,'right');
  showNumber(c,'/',800,393,85,GRAY,'center');
  showNumber(c,Math.round(progress*redWins),908,407,170,NAVY);
  txt(c,draws?'交锋胜场  ·  '+draws+' 平':'交锋胜场',800,460,25,GRAY,600,'center');
  const ratio=prior.length?blueWins/prior.length:0;
  rect(c,72,503,1456,11,RULE);
  rect(c,72,503,1456*ratio*progress,11,BLUE);
  const redWidth=prior.length?1456*redWins/prior.length*progress:0;
  rect(c,1528-redWidth,503,redWidth,11,NAVY);
  if(!prior.length) {empty(c,'双方阵容首次在这份档案中交手',390,663,820);return;}
  prior.slice(-4).reverse().forEach((game,i)=>{
    const y=569+i*63, actual=selectTeamSide(game,match,'blue');
    const other=actual==='blue'?'red':'blue';
    caption(c,dateLabel(game),72,y,205);
    label(c,game.sourceType+'  /  v'+game.version,320,y,25,540);
    const result=game.winner==='draw'?'平局':game.teams[game.winner].name+' 胜';
    label(c,result,1100,y,23,375,game.winner==='draw'?GRAY:teamColor(actual===game.winner?'blue':'red'),650,'right');
    showNumber(c,game.teams[actual].kills+' : '+game.teams[other].kills,1393,y+1,34,INK,'right');
    caption(c,'击杀',1414,y,110);
    line(c,72,y+21,1528,y+21,RULE);
  });
};

calls.lineup = (c,view) => {
  const {match}=view;
  heading(c,'五路首发','选手  /  本局选用模型');
  SIDES.forEach((side,i)=>{
    const x=i?867:72, w=661, align=i?'right':'left', edge=i?x+w-25:x+25;
    rect(c,x,208,w,80,teamColor(side));
    showNumber(c,match.teams[side].name,edge,267,49,WHITE,align,330);
  });
  ROLES.forEach((role,index)=>{
    const y=301+index*103;
    rect(c,72,y,1456,91,index%2?'#f1f4fb':'#e7edf8');
    rect(c,733,y,134,91,'#dbe4f7');
    showNumber(c,roleCodes[role],800,y+47,37,INK,'center',115);
    label(c,roleLabels[role],800,y+75,21,112,GRAY,600,'center');
    SIDES.forEach((side,i)=>{
      const player=match.players.find(p=>p.side===side&&p.role===role);
      if(!player)return;
      const faceX=i?1374:72, textX=i?1351:249, align=i?'right':'left';
      face(c,view,player,faceX,y,154,91);
      label(c,player.name,textX,y+41,37,451,INK,750,align);
      label(c,modelName(player),textX,y+76,25,451,teamColor(side),600,align);
    });
  });
};

calls.profile = (c,view,t) => {
  const {match}=view,p=focus(view), previous=priorGames(match);
  const stats=record(appearances(previous,p,'playerId'));
  heading(c,'选手档案',match.teams[p.side].name+'  /  '+roleLabels[p.role]);
  face(c,view,p,72,213,526,572);
  rect(c,72,714,526,71,teamColor(p.side));
  label(c,match.teams[p.side].name+'   /   '+p.seat,91,762,29,484,WHITE,660);
  const x=650;
  stamp(c,x,223,roleCodes[p.role],96);
  label(c,p.name,x,359,86,850,INK,780);
  caption(c,'本局终选模型',x,414,180);
  modelLabel(c,p,x+184,416,680,32,BLUE);
  line(c,x,484,1528,484,INK,2);
  const totals=match.players.map(player=>record(appearances(previous,player,'playerId')))
    .filter(entry=>entry.count);
  const keys=[['历史击杀','kills',x],['历史助攻','assists',945],['参团率','kp',1235]];
  for(const [title,key,left] of keys) {
    const v=stats[key];
    const available=stats.count&&v!=='—';
    const rank=1+totals.filter(entry=>parseFloat(entry[key])>parseFloat(v)).length;
    const formatted=available?(typeof v==='number'?Math.round(v*ease(t/1.15)):v):'—';
    caption(c,title,left,554,225);
    showNumber(c,formatted,left,630,60,BLUE,'left',170);
    if(available)showNumber(c,'#'+rank,left+183,629,27,GRAY,'left',63);
  }
  line(c,x,672,1528,672,RULE);
  label(c,stats.count?'赛前 '+stats.count+' 次出场  /  首发十人内排名':'本档案首次出场',x,733,25,625,GRAY);
};

calls.player = (c,view,t) => {
  const p=focus(view),g=view.match,prior=priorGames(g);
  heading(c,'焦点对位',roleLabels[p.role]+'  /  本局终选模型与历史表现');
  const duo=SIDES.map(side=>g.players.find(player=>player.side===side&&player.role===p.role));
  const totals=duo.map(player=>record(appearances(prior,player,'playerId').filter(a=>a.player.role===p.role)));
  duo.forEach((player,i)=>{
    const x=i?1164:72;
    face(c,view,player,x,225,364,407);
    rect(c,x,632,364,163,teamColor(player.side));
    label(c,player.name,x+16,678,38,332,WHITE,760);
    label(c,'终选模型',x+17,713,20,330,'#dce7ff',550);
    modelLabel(c,player,x+17,752,330,26,WHITE);
  });
  const rows=[['出场',a=>a.count],['KDA',a=>a.kda],['参团率',a=>a.kp],['每回合伤害',a=>a.pace],['选手胜率',a=>a.winrate]];
  rows.forEach(([name,get],i)=>{
    const y=295+i*102;
    showNumber(c,get(totals[0]),590,y+30,53,BLUE,'center',210);
    txt(c,name,800,y+15,24,GRAY,650,'center');
    showNumber(c,get(totals[1]),1010,y+30,53,NAVY,'center',210);
    line(c,468,y+58,1132,y+58,RULE);
  });
};

calls.pool = (c,view,t) => {
  const p=focus(view), previous=priorGames(view.match);
  const past=appearances(previous,p,'playerId');
  const models=new Map();
  for(const row of past) {
    if(!row.player.heroId || !row.player.hero)continue;
    if(!models.has(row.player.heroId))models.set(row.player.heroId,[]);
    models.get(row.player.heroId).push(row);
  }
  const pool=[...models.values()].sort((a,b)=>b.length-a.length||a[0].player.hero.localeCompare(b[0].player.hero));
  heading(c,'选手模型池',p.name+'  /  此前 '+past.length+' 次出场');
  face(c,view,p,72,220,400,375);
  rect(c,72,595,400,188,teamColor(p.side));
  label(c,p.name,91,653,44,362,WHITE,750);
  label(c,'本局终选',92,700,21,358,'#dce7ff',550);
  modelLabel(c,p,92,745,357,26,WHITE);
  const x=529,width=998;
  txt(c,'历史选用模型',x,268,22,GRAY);txt(c,'出场',1184,268,22,GRAY,650,'right');txt(c,'胜率',1511,268,22,GRAY,650,'right');
  line(c,x,288,1528,288,INK,2);
  if(!pool.length) {empty(c,'尚无该选手的历史选用记录',x,474,width);return;}
  const max=pool[0].length;
  pool.slice(0,5).forEach((list,i)=>{
    const y=320+i*90,total=record(list), progress=ease((t-.1-i*.1)/.8);
    label(c,list[0].player.hero,x,y+34,30,520);
    showNumber(c,total.count,1184,y+34,40,INK,'right',160);
    showNumber(c,total.winrate,1512,y+34,40,BLUE,'right',180);
    rect(c,x,y+53,width,5,RULE);rect(c,x,y+53,width*list.length/max*progress,5,BLUE);
  });
};

calls.impact = (c,view,t) => {
  const p=focus(view), previous=priorGames(view.match);
  const same=p.heroId && p.hero ? appearances(previous,p,'heroId') : [];
  const recent=same.slice(-2).reverse();
  const comparison=appearances(previous,p,'playerId').filter(({player})=>player.role===p.role&&player.heroId!==p.heroId).at(-1);
  if(recent.length===1&&comparison)recent.push(comparison);
  heading(c,'同模型使用效果',p.name+'  /  赛前出场样本');
  rect(c,72,214,1456,88,BLUE);
  label(c,'本局终选',95,269,23,164,WHITE,620);
  label(c,modelName(p),252,276,42,810,WHITE,720);
  label(c,'此前 '+same.length+' 次出场',1500,269,26,370,WHITE,650,'right');
  if(!recent.length) {
    face(c,view,p,72,337,329,434);
    label(c,p.name,462,493,70,1010);
    caption(c,p.heroId&&p.hero?'归档中尚无该模型的此前出场数据':'未记录终选模型，无法匹配历史出场',465,571,1000);
    return;
  }
  recent.forEach(({game,player},i)=>{
    const x=i?830:72;
    rect(c,x,335,697,416,FROST);
    const won=game.winner===player.side;
    stamp(c,x+19,354,game.winner==='draw'?'平':won?'胜':'负',70,game.winner==='draw'?GRAY:won?BLUE:NAVY);
    const used=player.heroId===p.heroId;
    label(c,used?'选用此模型':'该选手的其他模型',x+112,385,26,360);
    label(c,dateLabel(game),x+675,384,20,200,GRAY,500,'right');
    line(c,x+20,408,x+675,408,RULE);
    face(c,view,player,x+24,425,114,106);
    label(c,player.name,x+158,465,38,499,INK,750);
    modelLabel(c,player,x+158,505,508,25,BLUE);
    showNumber(c,player.k+' / '+player.d+' / '+player.a,x+21,604,63,INK,'left',375);
    label(c,'击杀 / 死亡 / 助攻',x+675,594,21,264,GRAY,500,'right');
    const pace=Math.round(player.damage/game.turns);
    stat(c,x+24,650,'每回合伤害',Math.round(pace*ease(t/.9)),300);
    stat(c,x+363,650,'英雄伤害',Math.round(player.damage*ease(t/.9)),296);
  });
  if(recent.length===1)empty(c,'仅有一次历史出场',849,545,647);
  caption(c,'伤害按回合统计 · 优先展示该模型最近两次出场',74,799,1410);
};

calls.strategy = (c,view,t) => {
  const p=focus(view),g=view.match, previous=priorGames(g);
  const historic=previous.flatMap(game=>game.players.filter(player=>player.role===p.role&&player.keystone)
    .map(player=>({game,player})));
  const selected=historic.filter(entry=>entry.player.keystone===p.keystone);
  const other=historic.filter(entry=>entry.player.keystone!==p.keystone);
  heading(c,'基石战术效果',roleLabels[p.role]+'  /  本局终选 '+modelName(p));
  const x=72;
  face(c,view,p,x,222,402,399);
  rect(c,x,620,402,145,BLUE);
  label(c,p.name,x+18,683,39,365,WHITE,750);
  label(c,p.keystoneName||'未记录基石',x+18,733,30,365,WHITE,650);
  if(!p.keystone){empty(c,'本局未记录该选手的基石',536,535,980);return;}
  label(c,'同位置历史均值',536,258,30,393);
  label(c,p.keystoneName,1196,259,26,280,BLUE,700,'right');
  label(c,'其他基石',1509,259,26,255,NAVY,700,'right');
  const average=(entries,key)=>entries.length?entries.reduce((n,e)=>n+e.player[key],0)/entries.length:null;
  const fields=[['历史出场',entries=>entries.length],['胜率',entries=>record(entries).winrate],
    ['对英雄伤害',entries=>average(entries,'damage')],['对塔伤害',entries=>average(entries,'towerDamage')],
    ['提供护盾量',entries=>average(entries,'shields')]];
  fields.forEach(([name,read],i)=>{
    const y=345+i*96;
    line(c,536,y-47,1515,y-47,RULE);
    label(c,name,536,y+11,28,395,INK);
    [selected,other].forEach((entries,j)=>{
      const v=read(entries),progress=ease((t-.07*i)/.9);
      const value=v===null?'—':(typeof v==='number'?Math.round(progress*v):v);
      showNumber(c,value,j?1508:1196,y+17,46,j?NAVY:BLUE,'right',238);
    });
  });
};

calls.ranking = (c,view,t) => {
  const previous=priorGames(view.match);
  heading(c,'选手单局伤害纪录','赛前档案  /  各选手最高值与当场模型');
  const peak=new Map();
  for(const game of previous)for(const player of game.players) {
    const best=peak.get(player.playerId);
    if(!best || best.player.damage<player.damage)peak.set(player.playerId,{game,player});
  }
  const recordList=[...peak.values()].sort((a,b)=>b.player.damage-a.player.damage||a.player.name.localeCompare(b.player.name));
  const ranking=recordList.slice(0,5);
  if(!ranking.length) {empty(c,'此前无已完成对局',72,454,1456);return;}
  const max=ranking[0].player.damage;
  ranking.forEach(({game,player},i)=>{
    const x=72+i*293, progress=ease((t-i*.1)/.92);
    const rank=1+recordList.filter(entry=>entry.player.damage>player.damage).length;
    face(c,view,player,x,238,277,280);
    rect(c,x,238,164,49,teamColor(player.side));
    label(c,game.teams[player.side].name+' / '+roleCodes[player.role],x+12,270,24,141,WHITE,730);
    label(c,player.name,x,565,34,272,INK,750);
    modelLabel(c,player,x,600,272,23,GRAY);
    showNumber(c,Math.round(player.damage*progress),x,691,72,BLUE,'left',194);
    showNumber(c,'#'+rank,x+267,687,35,NAVY,'right',65);
    rect(c,x,719,274,7,RULE);
    if(max)rect(c,x,719,274*player.damage/max*progress,7,BLUE);
    label(c,dateLabel(game),x,771,20,271,GRAY,550);
  });
};

calls.records = (c,view,t) => {
  const previous=priorGames(view.match);
  heading(c,'赛前纪录墙','此前 '+previous.length+' 局  /  纪录保持者与当场模型');
  const entries=previous.flatMap(game=>game.players.map(player=>({game,player})));
  if(!entries.length){empty(c,'此前无已完成对局',72,459,1456);return;}
  const metrics=[['单局击杀','k'],['英雄伤害','damage'],['攻塔伤害','towerDamage'],['护盾量','shields'],['有效答题数','quizHits']];
  metrics.forEach(([title,key],i)=>{
    const x=72+i*293,w=276;
    const high=Math.max(...entries.map(row=>row.player[key]));
    const leaders=entries.filter(row=>row.player[key]===high);
    const {player,game}=leaders[0];
    rect(c,x,224,w,62,teamColor(player.side));
    label(c,title,x+16,266,29,w-32,WHITE,700);
    face(c,view,player,x,286,w,257);
    label(c,player.name,x,592,35,w-5,INK,750);
    modelLabel(c,player,x,626,w-7,22,GRAY);
    showNumber(c,Math.round(high*ease((t-i*.1)/1.05)),x,707,66,BLUE,'left',w-70);
    showNumber(c,'#1',x+w-4,703,32,BLUE,'right',64);
    line(c,x,728,x+w,728,RULE,2);
    label(c,dateLabel(game)+'  /  '+game.teams[player.side].name,x,765,18,w,GRAY,600);
    if(leaders.length>1)label(c,'共有 '+leaders.length+' 条并列纪录',x,801,17,w,GRAY,500);
  });
};

calls.scout = (c,view,t) => {
  const previous=priorGames(view.match);
  heading(c,'五路攻势对比','此前 '+previous.length+' 场归档  /  分路场均对英雄伤害');
  stamp(c,72,218,view.match.teams.blue.name,132,BLUE);stamp(c,1396,218,view.match.teams.red.name,132,NAVY);
  const averages=ROLES.map(role=>SIDES.map(side=>{
    const appearances=previous.flatMap(g=>g.players.filter(p=>p.role===role&&p.side===side));
    return appearances.length?Math.round(appearances.reduce((n,p)=>n+p.damage,0)/appearances.length):null;
  }));
  const max=Math.max(1,...averages.flat().filter(v=>v!==null));
  ROLES.forEach((role,i)=>{
    const y=318+i*93;
    const [left,right]=averages[i];
    txt(c,roleLabels[role],800,y+18,28,INK,750,'center');
    showNumber(c,left===null?'—':left,95,y+23,43,BLUE,'left',164);
    showNumber(c,right===null?'—':right,1507,y+23,43,NAVY,'right',164);
    const width=455, progress=ease((t-.1*i)/.9);
    const a=width*(left||0)/max*progress, b=width*(right||0)/max*progress;
    rect(c,247,y-5,width,18,'#dce2ef');rect(c,898,y-5,width,18,'#dce2ef');
    rect(c,702-a,y-5,a,18,BLUE);rect(c,898,y-5,b,18,NAVY);
    line(c,72,y+51,1528,y+51,RULE);
  });
  if(!previous.length)caption(c,'归档首场，尚无历史伤害统计',73,805,1400);
};

calls.prediction = (c,view) => {
  const game=view.match, training=scrimsFor(game);
  heading(c,'赛前胜方预测','本机观赛选择');
  SIDES.forEach((side,i)=>{
    const x=i?812:72,w=716,col=teamColor(side);
    const selected=view.prediction===side;
    rect(c,x,239,w,390,selected?col:FROST);
    rect(c,x,239,w,7,col);
    const fg=selected?WHITE:col;
    teamWord(c,game,side,x+28,452,68,w-56,'left',fg);
    label(c,selected?'已选择':(view.prediction?'':'待选择'),x+31,566,26,w-55,fg,650);
    const wins=training.filter(row=>row.winner===side).length;
    const draws=training.filter(row=>row.winner==='draw').length;
    caption(c,'v1.5 离线训练赛',x,693,w);
    const lineScore=training.length ? wins+' W  /  '+(training.length-wins-draws)+' L'+(draws?'  /  '+draws+' D':'') : '—';
    showNumber(c,lineScore,x,772,65,INK,'left',w-26);
  });
};

export function drawPregame(c,id,view,t) {
  calls[id](c,view,t);
}
