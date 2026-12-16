import { test } from "vitest";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createAIAdapter } from "@/lib/ai/factory";
import { createCourseDraft } from "@/lib/domain/fixture";
import { coursePoints, makePlan, planTasks } from "@/lib/domain/assessment";
import { generateQuestions, QUESTION_VERSION } from "@/lib/generation/question-batch";
import { buildQuizUserPrompt, QUIZ_SYSTEM_PROMPT } from "@/lib/generation/prompts/scene-quiz.v2";
import { parseSceneResponse, validateSceneOutput } from "@/lib/generation/scene-schema";
import type { Course } from "@/lib/domain/schemas";

const dir = "eval/runs/quiz45";
const read = (path: string) => JSON.parse(readFileSync(path,"utf8"));
/** 仅容量和缺陷复测依赖本地地貌课归档。 */
function geography(): Course {
  return read("output/generation-reliability-20261104/course.json");
}

/** 每组单独保存初稿、复核和最终题目，已有结果直接复用。 */
async function run(course: Course, name: string, count: number, mode: "legacy"|"final"|"practice", history: string[] = []) {
  const path = dir + "/" + name + ".json";
  if (existsSync(path)) return read(path);
  const { adapter, sceneTimeoutMs } = createAIAdapter();
  const calls: object[] = [];
  const tasks = planTasks(makePlan(coursePoints(course.outlines), count));
  const questions: unknown[] = [];
  let signal = AbortSignal.timeout(sceneTimeoutMs);
  const call = async (systemPrompt:string,userPrompt:string,repair=false) => {
    if(name==="geo-guard" && !calls.length && existsSync(dir+"/geo-4.json")) {
      const original=read(dir+"/geo-4.json").calls[0];
      calls.push({...original,replayed:true});
      return original;
    }
    const start = Date.now();
    const result = await adapter.generateText({ systemPrompt,userPrompt,stage:repair?"repair":"scene",
      disableThinking:true,outputFormat:"json",maxOutputTokens:6000,requestId:randomUUID(),signal });
    calls.push({ ...result, repair, ms:Date.now()-start });
    return result;
  };
  let error;
  try {
    if (mode === "legacy") {
      const o = course.outlines.findLast(o=>o.type==="quiz")!;
      const draft = await call(QUIZ_SYSTEM_PROMPT+"\n本场恰好生成3题。",buildQuizUserPrompt(course,o,course.scenes.find(s=>s.order===o.order-1)?.summary));
      const out = validateSceneOutput(parseSceneResponse(draft.text,o),o);
      if (out.type==="quiz") questions.push(...out.content.questions);
    } else {
      const size = count<=5?count:Math.ceil(count/2);
      const avoid = [...history];
      for(let i=0;i<count;i+=size){
        signal=AbortSignal.timeout(sceneTimeoutMs);
        const batch=await generateQuestions(course,tasks.slice(i,i+size),call,{practice:mode==="practice",avoid});
        questions.push(...batch);
        avoid.push(...batch.map(q=>q.prompt));
      }
    }
  } catch(e) {
    error=e instanceof Error?e.message:"生成失败";
    if(!calls.length) throw e;
  }
  const row={name,topic:course.topic,mode,count,tasks,calls,questions,error,history,
    version:mode==="legacy"?"scene-quiz.v2":QUESTION_VERSION};
  writeFileSync(path, JSON.stringify(row,null,2));
  console.log(name, calls.length, questions.length,error??"ok");
  return row;
}

/** 按原页序对齐存档的讲稿和大纲。仅保留有完整教学页的公开样本。 */
function courses(): Course[] {
  const archive = read("eval/runs/candidate-v0.4-slide-quiz/2026-09-02T06-23-43-153Z/report.json").results;
  archive[1] = read("eval/runs/baseline-v0.3/2026-08-27T13-36-18-569Z/report.json").results[1];
  return archive.map(({course:c,topicId}:{course:Course;topicId:string})=>{
    const topic=read("eval/config/course-quality.v1.json").topics.find((t:{id:string})=>t.id===topicId);
    if(!topic.publicTopic || topic.containsPersonalData) throw Error("非公开样本");
    const base = createCourseDraft(topic.prompt,5);
    const outlines=c.outlines.map(o=>({...o,id:topicId+"-"+o.order}));
    const scenes=c.scenes.filter(s=>s.type!=="quiz").map(s=>({
      ...s,outlineId:outlines[s.order-1].id,
      actions:[{type:"speech",text:(s as unknown as {narration:string}).narration}],
    }));
    if(scenes.length!==4 || scenes.some(s=>!s.actions[0].text)) throw Error("教学页缺失");
    return {...base,title:c.title,outlines,scenes};
  });
}

test("DeepSeek 真实测验评测", async()=>{
  const mode=process.env.QUIZ_LIVE;
  if(!["pilot","batch","capacity","repeat","quality","audit","basic"].includes(mode??"") || process.env.AI_PROVIDER!=="deepseek" || process.env.AI_MODE!=="remote" ||
    new URL(process.env.DEEPSEEK_BASE_URL!).origin!=="https://api.deepseek.com") throw Error("请显式启用官方 DeepSeek 评测");
  mkdirSync(dir,{recursive:true});
  const tag=QUESTION_VERSION.split(".").slice(1).join("");
  if(mode==="audit") return (await import("./quiz-audit")).auditQuiz(tag);
  // 仅复测基础题的选项设计，单题结果与整卷验收分开存档。
  if(mode==="basic"){
    const list=courses();
    const jobs=list.flatMap((course,i)=>[1,2].map(n=>async()=>{
      const name=[i,n,"basic",tag].join("-");
      await run(course,name,1,"final");
      await (await import("./quiz-audit")).auditOne(name);
    }));
    await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()!();}));
    return;
  }
  // 两版练习面对相同的三道既往题，另外保留无历史的两轮末测。
  if(mode==="repeat" || mode==="quality"){
    const list=courses();
    const jobs=list.flatMap((course,i)=>{
      const prior=read(dir+"/"+i+"-1-v31.json").questions.map((q:{prompt:string})=>q.prompt);
      return [()=>run(course,i+"-repeat-"+tag,6,"practice",prior),
        ...(mode==="quality"?[1,2].map(n=>()=>run(course,[i,n,tag].join("-"),3,"final")):[])];
    });
    await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()!();}));
    return;
  }
  if(mode==="batch"){
    const list=courses();
    const jobs=list.flatMap((course,i)=>[1,2].flatMap(n=>(["legacy","final"] as const).map(m=>
      ()=>run(course,[i,n,m==="legacy"?m:tag].join("-"),3,m))));
    await Promise.all(Array.from({length:3},async()=>{while(jobs.length)await jobs.shift()!();}));
    return;
  }
  const geo=geography();
  if(mode==="capacity"){
    for(const count of [4,5,6,7,8]) {
      const result=await run(geo,tag+"-practice-"+count,count,count===4?"final":"practice");
      if(result.error) throw Error(result.error);
    }
    return;
  }
  const result=await run(geo,"geo-guard",4,"final");
  if(result.error) throw Error(result.error);
});
