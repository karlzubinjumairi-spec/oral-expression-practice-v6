const http = require("http");
const fs = require("fs");
const path = require("path");
const url = require("url");

const ROOT = __dirname;
const DATA = path.join(ROOT, "data.json");
const DB = path.join(ROOT, "attempts.json");
const PORT = Number(process.env.PORT || 3000);

function readJson(file, fallback){
  try { return JSON.parse(fs.readFileSync(file,"utf8")); } catch(e){ return fallback; }
}
function writeJson(file,obj){ fs.writeFileSync(file, JSON.stringify(obj,null,2),"utf8"); }
if(!fs.existsSync(DB)) writeJson(DB,{attempts:[]});

const MIME = {
 ".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",
 ".json":"application/json; charset=utf-8",".css":"text/css; charset=utf-8",
 ".svg":"image/svg+xml",".jpg":"image/jpeg",".png":"image/png",
 ".md":"text/plain; charset=utf-8",".txt":"text/plain; charset=utf-8"
};

function send(res,status,obj){
 res.writeHead(status,{"Content-Type":"application/json; charset=utf-8","Access-Control-Allow-Origin":"*"});
 res.end(JSON.stringify(obj));
}
function body(req){
 return new Promise((resolve,reject)=>{
   const chunks=[]; req.on("data",c=>chunks.push(c));
   req.on("end",()=>resolve(Buffer.concat(chunks)));
   req.on("error",reject);
 });
}
function assess(question, transcript){
 const t=(transcript||"").trim();
 const words=t? t.split(/\s+/).length:0;
 const sentences=(t.match(/[.!?]+/g)||[]).length;
 const connectors=(t.match(/\b(pada pendapat saya|sebagai contoh|oleh itu|selain itu|namun|kerana|sebab|kesan|cadangan|pertama|kedua|akhirnya)\b/gi)||[]).length;
 const vocab=(t.match(/\b(masyarakat|remaja|individu|tanggungjawab|kesedaran|langkah|membantu|mengurangkan|meningkatkan|memberi|mempengaruhi|positif|negatif)\b/gi)||[]).length;
 const base = Math.min(10, Math.max(3, Math.round(words/22)));
 const scores={
   isi:Math.min(10,base+1), huraian:Math.min(10,Math.max(3,base)),
   contoh:Math.min(10,Math.max(3,base-1+(connectors>1?1:0))),
   kosa_kata:Math.min(10,Math.max(3,base+(vocab>2?1:0))),
   tatabahasa:Math.min(10,Math.max(3,base)),
   kelancaran:Math.min(10,Math.max(3,base+(words>90?1:0))),
   sebutan:Math.min(10,Math.max(3,base)),
   organisasi:Math.min(10,Math.max(3,base+(connectors>2?1:0))),
   pendapat:Math.min(10,Math.max(3,base)),
   kesimpulan:Math.min(10,Math.max(3,base+(sentences>4?1:0)))
 };
 const total=Object.values(scores).reduce((a,b)=>a+b,0);
 const level=total>=85?"Cemerlang":total>=70?"Sangat Baik":total>=55?"Baik":total>=40?"Memadai":"Perlu Bimbingan";
 return {
   total, level, scores,
   strengths: words>=90 ? ["Idea dihuraikan dengan agak lengkap.","Penggunaan penanda wacana membantu organisasi."] : ["Pendirian dapat dikenal pasti.","Terdapat usaha memberikan huraian dan contoh."],
   improvements: words<90 ? ["Kembangkan jawapan dengan lebih banyak huraian dan contoh.","Gunakan penanda wacana untuk menghubungkan idea."] : ["Perincikan contoh supaya lebih konkrit.","Pelbagaikan kosa kata dan struktur ayat."],
   vocabulary:["memberi kesedaran","mengambil langkah","memberi kesan","sebagai contoh","oleh itu"],
   teacher_note:"Ini ialah penilaian formatif automatik. Guru disarankan menyemak rakaman dan menentukur markah sebelum penilaian rasmi."
 };
}

const server=http.createServer(async (req,res)=>{
 const u=url.parse(req.url,true);
 if(req.method==="GET" && u.pathname==="/api/dashboard") return send(res,200,readJson(DB,{attempts:[]}));
 if(req.method==="POST" && u.pathname==="/api/attempt"){
   try{const b=JSON.parse((await body(req)).toString("utf8")||"{}");const db=readJson(DB,{attempts:[]});db.attempts.push({...b,date:new Date().toISOString()});writeJson(DB,db);return send(res,200,{ok:true});}
   catch(e){return send(res,400,{error:"Data percubaan tidak sah."});}
 }
 if(req.method==="POST" && u.pathname==="/api/assess"){
   try{const b=JSON.parse((await body(req)).toString("utf8")||"{}");return send(res,200,assess(b.question,b.transcript));}
   catch(e){return send(res,400,{error:"Permintaan penilaian tidak sah."});}
 }
 if(req.method==="POST" && u.pathname==="/api/transcribe"){
   return send(res,501,{error:"Transkripsi pelayan belum dikonfigurasi. V6 menggunakan Web Speech API dalam pelayar jika disokong; jika tidak, semak atau masukkan transkrip secara manual."});
 }
 if(req.method==="GET"){
   let file=u.pathname==="/"?"/index.html":u.pathname;
   file=path.normalize(file).replace(/^(\.\.[\/\\])+/, "");
   const full=path.join(ROOT,file);
   if(full.startsWith(ROOT) && fs.existsSync(full) && fs.statSync(full).isFile()){
     res.writeHead(200,{"Content-Type":MIME[path.extname(full).toLowerCase()]||"application/octet-stream"});
     return fs.createReadStream(full).pipe(res);
   }
 }
 send(res,404,{error:"Not found"});
});
server.listen(PORT,()=>console.log(`Oral Expression Practice V6 running at http://localhost:${PORT}`));
