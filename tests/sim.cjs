// match simulation with the real logic script. usage: node sim.cjs case [matches] [quickDraw]
const fs=require('fs');let src=fs.readFileSync(__dirname+'/../index.html','utf8').match(/<script id="logic">([\s\S]*?)<\/script>/)[1];
const q=+process.argv[4]||2,nL=+process.argv[5]||24,nR=+process.argv[6]||31;
const L=new Function(src+';return BoomLogic')(),C={...L.CONFIG,quickDraw:q,demo:{...L.CONFIG.demo,fans:{left:nL,right:nR}}};
const which=process.argv[2],N=+process.argv[3]||10000;
let a=[...which].reduce((h,c)=>h*31+c.charCodeAt(0)|0,7+q);const rand=()=>{a=(a+0x6D2B79F5)|0;let t=Math.imul(a^(a>>>15),1|a);t=(t+Math.imul(t^(t>>>7),61|t))^t;return((t^(t>>>14))>>>0)/4294967296};
let win=0,ko=0,draw=0,rounds=0,same=0,pulls=0,none=0,jack=0,dodged=0;
for(let m=0;m<N;m++){
 // every choice of every round is made first, then one number
 const mine=[],foes=[];
 for(let r=0;r<C.rounds;r++){
  const to=L.demoOrder(rand,C),enemy=[...L.follow(rand,L.leanings(rand,'right',C),to,C),{camp:'right',name:'Rival sheriff',...to}];
  const tb=L.tally(enemy.map(p=>({camp:p.camp,chambers:[p.chamber]}))).right.chamber;
  const order=which==='even'?L.demoOrder(rand,C):which==='peek'?{chamber:(tb+4)%6+1}:which==='copy'?{chamber:tb}:which==='noorder'?null:{chamber:+which.slice(6)};
  const posse=L.follow(rand,L.leanings(rand,'left',C),order,C);if(order)posse.push({camp:'left',name:'Sheriff',...order});
  mine.push(posse);foes.push(enemy)}
 const res=L.resolveMatch({drawNumber:L.sha256(`${which}|${q}|${m}|${rand()}`),entries:[...L.enlist(mine),...L.enlist(foes)]},C);
 for(const x of res.log){rounds++;pulls+=x.steps.length;
  if(x.tally.left.chamber===x.tally.right.chamber)same++;
  if(!x.steps.some(s=>Object.values(s.shots).some(v=>v.attack)))none++;
  if(x.steps.some(s=>Object.values(s.shots).some(v=>v.dodged)))dodged++}
 win+=res.winner==='left'?1:res.winner==='draw'?.5:0;ko+=res.reason==='ko'||res.reason==='double-ko';draw+=res.winner==='draw'}
console.log(which.padEnd(8),`${nL} v ${nR} quick ${q}: win ${(100*win/N).toFixed(1)}% KO ${(100*ko/N).toFixed(1)}% draw ${(100*draw/N).toFixed(1)}% | rounds: same chamber ${(100*same/rounds).toFixed(1)}% pulls ${(pulls/rounds).toFixed(2)} no attack ${(100*none/rounds).toFixed(1)}% attack dodged ${(100*dodged/rounds).toFixed(1)}% (${N} matches)`);
