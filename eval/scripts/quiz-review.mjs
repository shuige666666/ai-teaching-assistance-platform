import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";

// 离线生成盲审表。只输出题面与反馈，答题前折叠答案，分组映射另存。
const dir = "eval/runs/quiz45/";
const escape = value => String(value).replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;");
const cards = new Map();
const key = [];
const metrics = [];
const quality = process.argv.includes("--quality");
const prefix = quality ? "quality-review" : "review";

/** 合并题面相同但顺序不同的题，避免评审看到重复样本。 */
function register(group, file, items, calls, planned=3, history=[]) {
  const sum = fn => calls.reduce((n,c)=>n+fn(c),0);
  metrics.push({group,file,planned,returned:items.length,calls:calls.length,
    ms:sum(c=>c.ms),input:sum(c=>c.usage.inputTokens),output:sum(c=>c.usage.outputTokens)});
  for(let i=0;i<planned;i++) {
    const q=items[i];
    if(!q){key.push({group,file,index:i+1,id:null});continue;}
    const labels=q.options.map(o=>o.label??o);
    const correct=labels.filter((_,j)=>q.correctOptionIndexes?.includes(j)||q.correctOptionIds?.includes(q.options[j].id));
    const hash=createHash("sha256").update(JSON.stringify([q.prompt,[...labels].sort(),correct.sort(),q.explanation])).digest("hex").slice(0,12);
    key.push({group,file,index:i+1,id:hash});
    cards.set(hash,`<article><small>${hash} · ${q.type==="single_choice"?"单选":"多选"}</small>
      <h3>${escape(q.prompt)}</h3>${labels.map(l=>`<label><input type="checkbox"> ${escape(l)}</label>`).join("")}
      <details><summary>核对答案</summary><b>${escape(correct.join(" / "))}</b><p>${escape(q.explanation)}</p></details>
      <select><option>未评</option><option>可直接使用</option><option>答案或歧义</option><option>条件不足</option><option>解析问题</option><option>其他修改</option></select>
      ${quality ? `<details><summary>对照历史及本组前题</summary>${[...history,...items.slice(0,i).map(x=>x.prompt)].map(p=>"<p>"+escape(p)+"</p>").join("") || "无前题"}</details>
      <select><option>未判难度</option><option>基础</option><option>进阶</option><option>挑战</option></select>
      <select><option>未判重复</option><option>实质重复</option><option>有新推理</option></select>
      <select><option>未判干扰</option><option>干扰合理</option><option>可凭措辞排除</option></select>` : ""}
      <input type="text" placeholder="评审备注"></article>`);
  }
}
for(let course=0;course<6;course++) for(const round of quality?[1,2,"repeat"]:[1,2]){
  for(const variant of quality?["v31","v324"]:["legacy","v31"]){
    const file=[course,round,variant].join("-");
    const r=JSON.parse(readFileSync(dir+file+".json","utf8"));
    if(quality) register(variant,file,r.questions,r.calls,r.count,r.history);
    else if(variant==="legacy") register("A",file,r.questions,r.calls);
    else {
      let draft=[];
      try { draft=JSON.parse(r.calls[0].text).questions??[]; } catch { /* 格式错误记录为缺题 */ }
      register("B",file,draft,r.calls.slice(0,1));
      register("C",file,r.questions,r.calls);
    }
  }
}
writeFileSync(dir+prefix+"-key.json",JSON.stringify({metrics,key},null,2));
writeFileSync(dir+prefix+".html",`<!doctype html><meta charset="utf-8"><title>课程测验盲审</title>
<style>body{max-width:820px;margin:4em auto;padding:0 1em;background:#f5f6fb;color:#18253e;font:16px/1.7 system-ui}article{padding:2em;background:white;border-radius:16px;margin:1em 0}h3,p,label{white-space:pre-wrap;overflow-wrap:anywhere}label,summary{display:block;cursor:pointer;padding:.5em}details{margin:1em 0;color:#2154ae}input,select,button{padding:.6em}button{position:sticky;top:1em}</style>
<h1>课程测验盲审</h1><p>共 ${cards.size} 道去重题。先选答案，再展开核对。请在关闭页面前导出记录。</p>
<button onclick="downloadResults()">导出评审记录</button>
${[...cards.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([,html])=>html).join("")}
<script>
function downloadResults(){
  const rows=Array.from(document.querySelectorAll("article"),a=>({
    id:a.querySelector("small").textContent.slice(0,12),
    choices:Array.from(a.querySelectorAll("input:checked"),i=>i.parentElement.textContent.trim()),
    rating:a.querySelector("select").value,notes:a.querySelector("input[type=text]").value,
    quality:Array.from(a.querySelectorAll("select"),s=>s.value).slice(1)
  }));
  const link=document.createElement("a");
  link.href=URL.createObjectURL(new Blob([JSON.stringify(rows,null,2)],{type:"application/json"}));
  link.download="ratings.json";link.click();
}
</script>`);
console.log(cards.size,"道独立题目");
