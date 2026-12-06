import { describe, expect, it } from "vitest";
import { chunks, cleanDictation, DEFAULT_PREFS, micError, registerPiper, speakWith, stopSpeaking, voiceScore } from "../src/ui/speech";

describe("voz local (Piper)", () => {
  const engine = (speak: () => Promise<void>) => { const calls = { speak: 0, stop: 0 }; registerPiper({ ready: async () => true, speak: async () => { calls.speak++; await speak(); }, stop: () => { calls.stop++; } }); return calls; };
  it("lee con Piper cuando está listo y el motor no es solo Windows", async () => {
    const c = engine(async () => {});
    await speakWith("Hola **mundo**", { ...DEFAULT_PREFS, engine: "auto" });
    expect(c.speak).toBe(1);
    await speakWith("Hola", { ...DEFAULT_PREFS, engine: "windows" });
    expect(c.speak).toBe(1);
    await speakWith("Hello", { ...DEFAULT_PREFS, lang: "en" }); // Piper only has a Spanish voice
    expect(c.speak).toBe(1);
  });
  it("si Piper falla, no revienta: cae a la voz de Windows (aquí no hay, así que termina sin error)", async () => {
    engine(async () => { throw new Error("boom"); });
    await expect(speakWith("Hola", DEFAULT_PREFS)).resolves.toBeUndefined();
  });
  it("callar corta la lectura y avisa a Piper", () => {
    const c = engine(async () => {});
    stopSpeaking();
    expect(c.stop).toBe(1);
  });
  it("parte el texto en trozos de frases sin pasarse de la longitud", () => {
    expect(chunks("Hola. ¿Qué tal? Bien.")).toEqual(["Hola. ¿Qué tal? Bien."]);
    const long = Array.from({ length: 40 }, (_, i) => `Frase número ${i}.`).join(" ");
    const parts = chunks(long, 100);
    expect(parts.length).toBeGreaterThan(3);
    expect(parts.every((p) => p.length <= 100)).toBe(true);
    expect(chunks("a".repeat(250) + " " + "b".repeat(250), 300).every((p) => p.length <= 300)).toBe(true);
    expect(chunks("")).toEqual([]);
    expect(chunks("Mide 3.5 metros. Bien.", 18)).toEqual(["Mide 3.5 metros.", "Bien."]);
    expect(chunks("Mide 3.5 metros.", 300)).toEqual(["Mide 3.5 metros."]);
    expect(chunks("Hasta 2.5. Luego 3.5 más.", 12).join(" ")).toContain("2.5.");
  });
});

describe("dictado", () => {
  it("quita marcas de sonido y caracteres de control antes de escribir en la terminal", () => {
    expect(cleanDictation(" [BLANK_AUDIO] ")).toBe("");
    expect(cleanDictation("(música) hola\n  qué tal [ Silence ]")).toBe("hola qué tal");
    expect(cleanDictation("rm -rf x\r\n\x1b[A\x03 listo")).toBe("rm -rf x [A listo");
    expect(cleanDictation("*risas*")).toBe("");
    expect(cleanDictation("usa array[0] y (foo) con *args*")).toBe("usa array[0] y (foo) con *args*");
    expect(cleanDictation("[Música] hola (Aplausos)")).toBe("hola");
    expect(cleanDictation("crea una tarea")).toBe("crea una tarea");
  });
  it("ordena las voces: Natural > online > modernas > Desktop", () => {
    const s = (name: string, lang = "es-ES") => voiceScore({ name, lang });
    expect(s("Microsoft Elvira Online (Natural) - Spanish (Spain)")).toBeGreaterThan(s("Microsoft Pablo - Spanish (Spain)"));
    expect(s("Microsoft Pablo - Spanish (Spain)")).toBeGreaterThan(s("Microsoft Helena Desktop - Spanish (Spain)"));
    expect(s("Microsoft Pablo", "es-ES")).toBeGreaterThan(s("Microsoft Pablo", "es-MX"));
  });
  it("explica los fallos del micrófono en castellano", () => {
    expect(micError(new DOMException("x", "NotAllowedError"))).toContain("Micrófono bloqueado");
    expect(micError(new DOMException("x", "NotFoundError"))).toBe("No hay micrófono");
    expect(micError(new Error("boom"))).toContain("boom");
  });
});

import { isEcho, isNoise, extractWake } from "../src/ui/speech";
describe("call filters", () => {
  it("drops whisper hallucinations and too-short texts", () => {
    for (const t of ["Gracias por ver el vídeo.", "Subtítulos realizados por la comunidad de Amara.org", "¡Suscríbete!", "Gracias.", "Bla", ""]) expect(isNoise(t), t).toBe(true);
    for (const t of ["Resume mis tareas de hoy", "Abre notas", "Muchas gracias por la ayuda con el informe", "Sí", "No", "Vale", "Hazlo", "Cancela", "Para", "Repite"]) expect(isNoise(t), t).toBe(false);
  });
  it("detects the assistant's own voice", () => {
    const reply = "Tienes tres tareas para hoy: terminar el informe, llamar al banco y revisar el correo.";
    expect(isEcho("llamar al banco y revisar el correo", reply)).toBe(true);
    expect(isEcho("terminar el informe llamar banco revisar correo", reply)).toBe(true);
    expect(isEcho("qué tiempo hace mañana", reply)).toBe(false);
    expect(isEcho("hola", "")).toBe(false);
    expect(isEcho("si", "Eso es así de simple")).toBe(false); // whole words, not characters
    expect(isEcho("así de", "Eso es así de simple")).toBe(false); // fewer than 3 words never counts as echo
  });
  it("finds Ok Jarvis only at the start", () => {
    expect(extractWake("Ok Jarvis, resume mis tareas")).toBe("resume mis tareas");
    expect(extractWake("Oye Yarvis")).toBe("");
    expect(extractWake("jarvis qué hora es")).toBeNull(); // bare name with more text needs the prefix
    expect(extractWake("Jarvis.")).toBe("");
    expect(extractWake("ayer hablé con Jarvis de eso")).toBeNull();
    expect(extractWake("Hablé con Jarvis ayer")).toBeNull();
    expect(extractWake("Ayer te dije ok jarvis, apaga")).toBeNull();
    expect(extractWake("Járvis")).toBe("");
    expect(extractWake("Yárvis")).toBe("");
    expect(extractWake("Okey, Jarvis, abre las notas")).toBe("abre las notas");
    expect(extractWake("OK JARVIS ¿QUÉ HORA ES?")).toBe("¿QUÉ HORA ES?");
    expect(extractWake("Hola Jarvis, qué tal")).toBe("qué tal");
    expect(extractWake("Oye Jarbi, resume")).toBe("resume");
    expect(extractWake("Ok Yarves resume")).toBe("resume");
    expect(extractWake("Ok Jarvisimo")).toBeNull();
    expect(extractWake("¡Hey, Jarvis!")).toBe("");
    expect(extractWake("resume mis tareas")).toBeNull();
  });
});
