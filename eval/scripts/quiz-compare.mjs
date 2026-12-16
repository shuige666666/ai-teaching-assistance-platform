import { readFileSync, existsSync } from "node:fs";

const read = name => JSON.parse(readFileSync("eval/runs/quiz45/" + name + ".json","utf8"));
const versions = ["v31",process.argv[2]??"v324"];
const sum = (list,fn) => list.reduce((s,x)=>s+fn(x),0);
const names=Array.from({length:6},(_,i)=>["1","2","repeat"].map(n=>i+"-"+n)).flat();
const sets=names.map(name=>versions.map(v=>read(name+"-"+v)));

/** 交付率以计划题数为分母。比较质量时仅保留两版均完整交付的组。 */
for(const [i,version] of versions.entries()){
  const groups=sets.map(pair=>pair[i]);
  const calls=groups.flatMap(g=>g.calls);
  console.log(version,{
    complete:groups.filter(g=>g.questions.length===g.count).length,
    final:sum(groups.filter(g=>g.mode==="final"),g=>g.questions.length),
    practice:sum(groups.filter(g=>g.mode==="practice"),g=>g.questions.length),
    calls:calls.length, ms:sum(calls,c=>c.ms),
    tokens:sum(calls,c=>c.usage.inputTokens+c.usage.outputTokens),
  });
  const paired=sets.filter(pair=>pair.every(g=>g.questions.length===g.count));
  const rows=paired.flatMap(pair=>{
    const g=pair[i];
    const audit=read("audit-"+g.name);
    return g.questions.map((q,j)=>({...audit.rows[j],q,mode:g.mode,target:q.task.complexity}));
  });
  const practice=rows.filter(r=>r.mode==="practice");
  const single=rows.filter(r=>r.q.type==="single_choice");
  const cues=single.filter(({q})=>{
    const lengths=q.options.map(o=>o.label.replace(/\s/g,"").length);
    const index=q.options.findIndex(o=>q.correctOptionIds.includes(o.id));
    const other=Math.max(...lengths.filter((_,j)=>j!==index));
    return lengths[index]>=other*1.6 && lengths[index]-other>=10;
  });
  console.log({
    paired:paired.length,rows:rows.length,practice:practice.length,
    repeats:practice.filter(r=>/^[HQ]\d+/.test(r.repeat)).length,
    historical:practice.filter(r=>/^H\d+/.test(r.repeat)).length,
    absolute:single.filter(({q})=>q.options.filter(o=>!q.correctOptionIds.includes(o.id) &&
      /一定|永久|永远|必定|必然|只能|只要|只由|只取决于|不可能|无需任何|无论|绝不|总是|一律|任何情况下/.test(o.label)).length>=2).length,
    weakItems:rows.filter(r=>r.weak>0).length,
    weakOptions:sum(rows,r=>r.weak),wrongOptions:sum(rows,r=>r.q.options.length-r.q.correctOptionIds.length),
    cues:cues.length,single:single.length,
    match:rows.filter(r=>["基础","进阶","挑战"][r.level-1]===r.target).length,
  });
  for(const target of ["基础","进阶","挑战"]){
    const part=rows.filter(r=>r.target===target);
    console.log(target,part.length,sum(part,r=>r.level)/part.length,[1,2,3].map(level=>part.filter(r=>r.level===level).length));
  }
}

/** 本轮实际消耗，包括排错、中间版及自动评审，排除以前已有的旧末测。 */
const fresh = names.flatMap(name=>["v32","v321","v322","v323","v324",...(name.endsWith("repeat")?["v31"]:["basic-v324"])].map(v=>name+"-"+v))
  .filter(name=>existsSync("eval/runs/quiz45/"+name+".json"));
const audits=names.flatMap(name=>["v31","v322","v323","v324","basic-v324"].map(v=>"audit-"+name+"-"+v))
  .filter(name=>existsSync("eval/runs/quiz45/"+name+".json"));
const usage=[...fresh.flatMap(n=>read(n).calls),...audits.map(read)];
console.log("本轮已归档调用",usage.length,sum(usage,c=>c.usage.inputTokens),sum(usage,c=>c.usage.outputTokens));
