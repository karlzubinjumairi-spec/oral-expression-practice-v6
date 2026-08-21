const http = require("http");
const fs = require("fs");
const path = require("path");
const url = require("url");

const ROOT = __dirname;
const DB = path.join(ROOT, "attempts.json");
const PORT = Number(process.env.PORT || 3000);

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || "";

const TRANSCRIBE_MODEL =
  process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe";

const ASSESS_MODEL =
  process.env.OPENAI_ASSESS_MODEL || "gpt-5.6-luna";

const MAX_AUDIO_BYTES = 25 * 1024 * 1024;

if (!fs.existsSync(DB)) {
  fs.writeFileSync(
    DB,
    JSON.stringify({ attempts: [] }, null, 2),
    "utf8"
  );
}

/* =========================================================
   BASIC HELPERS
========================================================= */

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    return fallback;
  }
}

function writeJson(file, obj) {
  fs.writeFileSync(
    file,
    JSON.stringify(obj, null, 2),
    "utf8"
  );
}

function send(res, status, obj) {
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Allow-Methods": "GET,POST,OPTIONS"
  });

  res.end(JSON.stringify(obj));
}

function body(req, maxBytes = 2 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;

    req.on("data", chunk => {
      total += chunk.length;

      if (total > maxBytes) {
        reject(new Error("REQUEST_TOO_LARGE"));
        req.destroy();
        return;
      }

      chunks.push(chunk);
    });

    req.on("end", () => {
      resolve(Buffer.concat(chunks));
    });

    req.on("error", reject);
  });
}

function mimeFromExtension(ext) {
  const map = {
    ".webm": "audio/webm",
    ".mp4": "audio/mp4",
    ".m4a": "audio/mp4",
    ".ogg": "audio/ogg",
    ".wav": "audio/wav",
    ".mpeg": "audio/mpeg",
    ".mp3": "audio/mpeg"
  };

  return map[ext.toLowerCase()] || "audio/webm";
}

function safeJsonFromText(text) {
  if (!text) return null;

  let cleaned = String(text).trim();

  cleaned = cleaned
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned);
  } catch (e) {}

  const first = cleaned.indexOf("{");
  const last = cleaned.lastIndexOf("}");

  if (first !== -1 && last !== -1 && last > first) {
    try {
      return JSON.parse(
        cleaned.slice(first, last + 1)
      );
    } catch (e) {}
  }

  return null;
}

/* =========================================================
   OPENAI TRANSCRIPTION
========================================================= */

async function transcribeAudio(audioBuffer, contentType) {
  if (!OPENAI_API_KEY) {
    throw new Error(
      "OPENAI_API_KEY belum dikonfigurasi di Render."
    );
  }

  if (!audioBuffer || !audioBuffer.length) {
    throw new Error("Rakaman audio kosong.");
  }

  if (audioBuffer.length > MAX_AUDIO_BYTES) {
    throw new Error(
      "Rakaman terlalu besar. Sila pastikan rakaman tidak melebihi 25 MB."
    );
  }

  const extension =
    contentType.includes("mp4") ||
    contentType.includes("m4a")
      ? ".m4a"
      : contentType.includes("ogg")
      ? ".ogg"
      : contentType.includes("wav")
      ? ".wav"
      : ".webm";

  const file = new File(
    [audioBuffer],
    `oral-response${extension}`,
    {
      type: contentType || "audio/webm"
    }
  );

  const form = new FormData();

  form.append(
    "file",
    file
  );

  form.append(
    "model",
    TRANSCRIBE_MODEL
  );

  form.append(
    "language",
    "ms"
  );

  form.append(
    "prompt",
    "Ini ialah rakaman pelajar Bahasa Melayu Singapura. Kekalkan perkataan Bahasa Melayu, nama tempat di Singapura, istilah pendidikan, penanda wacana dan struktur ayat Bahasa Melayu dengan tepat."
  );

  const response = await fetch(
    "https://api.openai.com/v1/audio/transcriptions",
    {
      method: "POST",
      headers: {
        Authorization:
          `Bearer ${OPENAI_API_KEY}`
      },
      body: form
    }
  );

  const text = await response.text();

  if (!response.ok) {
    console.error(
      "OpenAI transcription error:",
      response.status,
      text
    );

    throw new Error(
      `OpenAI transcription gagal (${response.status}).`
    );
  }

  let data;

  try {
    data = JSON.parse(text);
  } catch (e) {
    throw new Error(
      "Respons transkripsi OpenAI tidak sah."
    );
  }

  return {
    text: data.text || "",
    model: TRANSCRIBE_MODEL
  };
}

/* =========================================================
   AI ASSESSMENT
========================================================= */

async function aiAssess(question, transcript) {
  if (!OPENAI_API_KEY) {
    return fallbackAssess(
      question,
      transcript
    );
  }

  const t = String(
    transcript || ""
  ).trim();

  if (!t) {
    return fallbackAssess(
      question,
      transcript
    );
  }

  const prompt = `
Anda ialah pemeriksa Bahasa Melayu untuk latihan ekspresi lisan
pelajar Singapura.

Soalan:
${question || "Tiada soalan diberikan."}

Transkrip pelajar:
${t}

Nilai respons pelajar secara formatif.

Fokus kepada:
1. Isi dan relevan dengan soalan.
2. Huraian dan perkembangan idea.
3. Contoh atau bukti.
4. Kosa kata Bahasa Melayu.
5. Tatabahasa dan struktur ayat.
6. Kelancaran berdasarkan bentuk bahasa yang digunakan.
7. Organisasi dan penanda wacana.
8. Pendapat/pandangan.
9. Kesimpulan.
10. Kualiti keseluruhan respons.

Jangan mereka-reka kesalahan yang tidak terdapat dalam transkrip.

Berikan markah setiap kriteria antara 0 hingga 10.

Berikan tepat:
- 3 kekuatan
- 3 kelemahan
- 3 cadangan tindakan
- 5 kosa kata/frasa yang boleh membantu pelajar

Jawapan WAJIB dalam JSON sahaja:

{
  "total": 0,
  "level": "",
  "scores": {
    "isi": 0,
    "huraian": 0,
    "contoh": 0,
    "kosa_kata": 0,
    "tatabahasa": 0,
    "kelancaran": 0,
    "organisasi": 0,
    "pendapat": 0,
    "kesimpulan": 0
  },
  "strengths": [],
  "improvements": [],
  "actions": [],
  "vocabulary": [],
  "teacher_note": ""
}

Jumlah maksimum ialah 90.
Gunakan tahap:
80-90 = Cemerlang
70-79 = Sangat Baik
55-69 = Baik
40-54 = Memadai
0-39 = Perlu Bimbingan
`;

  const response = await fetch(
    "https://api.openai.com/v1/responses",
    {
      method: "POST",
      headers: {
        "Content-Type":
          "application/json",
        Authorization:
          `Bearer ${OPENAI_API_KEY}`
      },
      body: JSON.stringify({
        model: ASSESS_MODEL,
        input: prompt
      })
    }
  );

  const raw = await response.text();

  if (!response.ok) {
    console.error(
      "OpenAI assessment error:",
      response.status,
      raw
    );

    return fallbackAssess(
      question,
      transcript
    );
  }

  let data;

  try {
    data = JSON.parse(raw);
  } catch (e) {
    return fallbackAssess(
      question,
      transcript
    );
  }

  let outputText = "";

  if (data.output_text) {
    outputText = data.output_text;
  } else if (Array.isArray(data.output)) {
    for (const item of data.output) {
      if (
        item.type === "message" &&
        Array.isArray(item.content)
      ) {
        for (const content of item.content) {
          if (
            content.type === "output_text" &&
            content.text
          ) {
            outputText += content.text;
          }
        }
      }
    }
  }

  const result =
    safeJsonFromText(outputText);

  if (!result) {
    console.error(
      "AI assessment bukan JSON:",
      outputText
    );

    return fallbackAssess(
      question,
      transcript
    );
  }

  return result;
}

/* =========================================================
   FALLBACK ASSESSMENT
========================================================= */

function fallbackAssess(question, transcript) {
  const t = String(
    transcript || ""
  ).trim();

  const words = t
    ? t.split(/\s+/).length
    : 0;

  const connectors =
    (
      t.match(
        /\b(pada pendapat saya|sebagai contoh|oleh itu|selain itu|namun|kerana|sebab|kesan|cadangan|pertama|kedua|akhirnya)\b/gi
      ) || []
    ).length;

  const vocab =
    (
      t.match(
        /\b(masyarakat|remaja|individu|tanggungjawab|kesedaran|langkah|membantu|mengurangkan|meningkatkan|memberi|mempengaruhi|positif|negatif)\b/gi
      ) || []
    ).length;

  const base =
    Math.min(
      10,
      Math.max(
        3,
        Math.round(words / 22)
      )
    );

  const scores = {
    isi: Math.min(10, base + 1),

    huraian:
      Math.min(
        10,
        Math.max(3, base)
      ),

    contoh:
      Math.min(
        10,
        Math.max(
          3,
          base -
            1 +
            (connectors > 1 ? 1 : 0)
        )
      ),

    kosa_kata:
      Math.min(
        10,
        Math.max(
          3,
          base +
            (vocab > 2 ? 1 : 0)
        )
      ),

    tatabahasa:
      Math.min(
        10,
        Math.max(3, base)
      ),

    kelancaran:
      Math.min(
        10,
        Math.max(
          3,
          base +
            (words > 90 ? 1 : 0)
        )
      ),

    organisasi:
      Math.min(
        10,
        Math.max(
          3,
          base +
            (connectors > 2 ? 1 : 0)
        )
      ),

    pendapat:
      Math.min(
        10,
        Math.max(3, base)
      ),

    kesimpulan:
      Math.min(
        10,
        Math.max(
          3,
          base +
            (connectors > 4 ? 1 : 0)
        )
      )
  };

  const total =
    Object.values(scores)
      .reduce(
        (a, b) => a + b,
        0
      );

  const level =
    total >= 80
      ? "Cemerlang"
      : total >= 70
      ? "Sangat Baik"
      : total >= 55
      ? "Baik"
      : total >= 40
      ? "Memadai"
      : "Perlu Bimbingan";

  return {
    total,
    level,
    scores,

    strengths:
      words >= 90
        ? [
            "Idea dihuraikan dengan agak lengkap.",
            "Penggunaan penanda wacana membantu organisasi.",
            "Respons menunjukkan usaha mengembangkan pendapat."
          ]
        : [
            "Pendirian dapat dikenal pasti.",
            "Terdapat usaha memberikan huraian.",
            "Respons masih berkaitan dengan soalan."
          ],

    improvements:
      words < 90
        ? [
            "Kembangkan jawapan dengan lebih banyak huraian.",
            "Berikan contoh yang lebih khusus.",
            "Gunakan lebih banyak penanda wacana."
          ]
        : [
            "Perincikan contoh supaya lebih konkrit.",
            "Pelbagaikan kosa kata.",
            "Gunakan struktur ayat yang lebih matang."
          ],

    actions: [
      "Gunakan rangka LIHAT → HURAI → SEBAB → KESAN → CONTOH → PENDAPAT → CADANGAN.",
      "Masukkan sekurang-kurangnya dua contoh khusus.",
      "Semak imbuhan, kata hubung dan struktur ayat."
    ],

    vocabulary: [
      "memberi kesedaran",
      "mengambil langkah",
      "memberi kesan",
      "sebagai contoh",
      "oleh itu"
    ],

    teacher_note:
      "Penilaian ini ialah penilaian formatif automatik."
  };
}

/* =========================================================
   HTTP SERVER
========================================================= */

const server =
  http.createServer(
    async (req, res) => {

      const u =
        url.parse(
          req.url,
          true
        );

      /* CORS preflight */
      if (
        req.method === "OPTIONS"
      ) {
        res.writeHead(
          204,
          {
            "Access-Control-Allow-Origin": "*",
            "Access-Control-Allow-Headers":
              "Content-Type",
            "Access-Control-Allow-Methods":
              "GET,POST,OPTIONS"
          }
        );

        return res.end();
      }

      /* -----------------------------------------
         HEALTH CHECK
      ----------------------------------------- */

      if (
        req.method === "GET" &&
        u.pathname === "/api/health"
      ) {
        return send(
          res,
          200,
          {
            ok: true,
            openai:
              Boolean(
                OPENAI_API_KEY
              ),
            transcriptionModel:
              TRANSCRIBE_MODEL,
            assessmentModel:
              ASSESS_MODEL
          }
        );
      }

      /* -----------------------------------------
         DASHBOARD
      ----------------------------------------- */

      if (
        req.method === "GET" &&
        u.pathname === "/api/dashboard"
      ) {
        return send(
          res,
          200,
          readJson(
            DB,
            { attempts: [] }
          )
        );
      }

      /* -----------------------------------------
         SAVE ATTEMPT
      ----------------------------------------- */

      if (
        req.method === "POST" &&
        u.pathname === "/api/attempt"
      ) {
        try {
          const raw =
            await body(
              req,
              2 * 1024 * 1024
            );

          const data =
            JSON.parse(
              raw.toString(
                "utf8"
              ) || "{}"
            );

          const db =
            readJson(
              DB,
              { attempts: [] }
            );

          db.attempts.push({
            ...data,
            date:
              new Date()
                .toISOString()
          });

          writeJson(
            DB,
            db
          );

          return send(
            res,
            200,
            { ok: true }
          );

        } catch (e) {
          return send(
            res,
            400,
            {
              error:
                "Data percubaan tidak sah."
            }
          );
        }
      }

      /* -----------------------------------------
         TRANSCRIBE AUDIO
      ----------------------------------------- */

      if (
        req.method === "POST" &&
        u.pathname === "/api/transcribe"
      ) {

        try {

          const contentType =
            String(
              req.headers[
                "content-type"
              ] ||
                "audio/webm"
            )
              .split(";")[0]
              .trim();

          const audio =
            await body(
              req,
              MAX_AUDIO_BYTES
            );

          const result =
            await transcribeAudio(
              audio,
              contentType
            );

          return send(
            res,
            200,
            {
              ok: true,
              text:
                result.text,
              model:
                result.model
            }
          );

        } catch (e) {

          console.error(
            "Transcription route error:",
            e
          );

          const message =
            e.message ===
            "OPENAI_API_KEY belum dikonfigurasi di Render."
              ? e.message
              : e.message ===
                "REQUEST_TOO_LARGE"
              ? "Rakaman terlalu besar."
              : e.message ||
                "Transkripsi gagal.";

          return send(
            res,
            500,
            {
              ok: false,
              error: message
            }
          );
        }
      }

      /* -----------------------------------------
         AI ASSESSMENT
      ----------------------------------------- */

      if (
        req.method === "POST" &&
        u.pathname === "/api/assess"
      ) {

        try {

          const raw =
            await body(
              req,
              2 * 1024 * 1024
            );

          const data =
            JSON.parse(
              raw.toString(
                "utf8"
              ) || "{}"
            );

          const result =
            await aiAssess(
              data.question,
              data.transcript
            );

          return send(
            res,
            200,
            result
          );

        } catch (e) {

          console.error(
            "Assessment error:",
            e
          );

          return send(
            res,
            500,
            {
              error:
                "Penilaian AI gagal."
            }
          );
        }
      }

      /* -----------------------------------------
         STATIC FILES
      ----------------------------------------- */

      if (
        req.method === "GET"
      ) {

        let file =
          u.pathname === "/"
            ? "/index.html"
            : u.pathname;

        file =
          path
            .normalize(file)
            .replace(
              /^(\.\.[\/\\])+/, 
              ""
            );

        const full =
          path.join(
            ROOT,
            file
          );

        if (
          full.startsWith(
            ROOT
          ) &&
          fs.existsSync(full) &&
          fs.statSync(full).isFile()
        ) {

          const ext =
            path
              .extname(full)
              .toLowerCase();

          const MIME = {
            ".html":
              "text/html; charset=utf-8",
            ".js":
              "text/javascript; charset=utf-8",
            ".json":
              "application/json; charset=utf-8",
            ".css":
              "text/css; charset=utf-8",
            ".svg":
              "image/svg+xml",
            ".jpg":
              "image/jpeg",
            ".jpeg":
              "image/jpeg",
            ".png":
              "image/png",
            ".md":
              "text/plain; charset=utf-8",
            ".txt":
              "text/plain; charset=utf-8"
          };

          res.writeHead(
            200,
            {
              "Content-Type":
                MIME[ext] ||
                "application/octet-stream"
            }
          );

          return fs
            .createReadStream(full)
            .pipe(res);
        }
      }

      return send(
        res,
        404,
        {
          error:
            "Not found"
        }
      );
    }
  );

server.listen(
  PORT,
  () => {
    console.log(
      `Oral Expression Practice V6 running on port ${PORT}`
    );
  }
);
