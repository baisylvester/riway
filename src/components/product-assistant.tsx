"use client";
import { useState, useRef, useEffect } from "react";
import Link from "@/components/localized-link";
import {
  assistantResponseSchema,
  assistantVoiceText,
} from "@/lib/product-assistant";
import {
  assistantCheckoutPath,
  type AssistantShoppingAction,
} from "@/lib/assistant-shopping";
import { useLocale } from "./locale-provider";
import type { z } from "zod";
type Answer = z.infer<typeof assistantResponseSchema>;
export function ProductAssistant({
  voiceEnabled,
  shop,
}: {
  voiceEnabled: boolean;
  shop?: (action: AssistantShoppingAction) => {
    message: string;
    viewBag?: boolean;
  };
}) {
  const { locale } = useLocale();
  const [question, setQuestion] = useState("");
  const [orderId, setOrderId] = useState("");
  const [consent, setConsent] = useState(false);
  const [voiceConsent, setVoiceConsent] = useState(false);
  const [answer, setAnswer] = useState<{
    data: Answer;
    mode: "knowledge" | "order";
    viewBag?: boolean;
  } | null>(null);
  const [voiceDraft, setVoiceDraft] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [voiceBusy, setVoiceBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disposed = useRef(false);
  const voiceAllowed = useRef(false);
  const voiceSequence = useRef(0);
  const transcription = useRef<AbortController | null>(null);
  const asking = useRef<{
    controller: AbortController;
    mode: "knowledge" | "order";
  } | null>(null);
  function discardVoice() {
    voiceAllowed.current = false;
    voiceSequence.current++;
    transcription.current?.abort();
    if (timer.current) clearTimeout(timer.current);
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach((t) => t.stop());
  }
  function changeConsent(kind: "assistant" | "voice", checked: boolean) {
    if (kind === "assistant") {
      setConsent(checked);
      if (!checked) {
        if (asking.current?.mode === "knowledge") {
          asking.current.controller.abort();
          asking.current = null;
          setBusy(false);
        }
        setAnswer((current) =>
          current?.mode === "knowledge" ? null : current,
        );
        window.speechSynthesis?.cancel();
        setMessage("");
      }
    } else setVoiceConsent(checked);
    // Update before stopping the recorder: onstop can run before effects.
    const allowed =
      kind === "assistant" ? checked && voiceConsent : consent && checked;
    voiceAllowed.current = allowed;
    if (!allowed) {
      discardVoice();
      setRecording(false);
      setVoiceBusy(false);
      setVoiceDraft("");
    }
  }
  useEffect(() => {
    disposed.current = false;
    return () => {
      disposed.current = true;
      asking.current?.controller.abort();
      discardVoice();
      window.speechSynthesis?.cancel();
    };
  }, []);
  async function ask(mode: "knowledge" | "order") {
    if (asking.current || (mode === "knowledge" && !consent)) return;
    const controller = new AbortController();
    asking.current = { controller, mode };
    const current = () => !disposed.current && !controller.signal.aborted;
    window.speechSynthesis?.cancel();
    setBusy(true);
    setMessage("");
    setAnswer(null);
    try {
      const response = await fetch("/api/assistant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          mode === "knowledge"
            ? { mode, question, consent, locale }
            : { mode, orderId },
        ),
        signal: AbortSignal.any([
          controller.signal,
          AbortSignal.timeout(15000),
        ]),
      });
      const data = await response.json();
      if (!current()) return;
      if (!response.ok) {
        setMessage(data.error?.message ?? "The assistant is unavailable.");
        return;
      }
      const parsed = assistantResponseSchema.safeParse(data);
      if (!parsed.success) throw new Error();
      const shopping =
        mode === "knowledge" && shop && parsed.data.shopping
          ? shop(parsed.data.shopping)
          : null;
      setAnswer({
        data: shopping
          ? { ...parsed.data, message: shopping.message }
          : parsed.data,
        mode,
        viewBag: shopping?.viewBag,
      });
    } catch {
      if (!current()) return;
      setMessage(
        "The assistant could not answer. Please try again or contact support.",
      );
    } finally {
      if (asking.current?.controller === controller) {
        asking.current = null;
        if (!disposed.current) setBusy(false);
      }
    }
  }
  async function startRecording() {
    if (!voiceAllowed.current || busy || voiceBusy || recording) return;
    const sequence = ++voiceSequence.current;
    const current = () =>
      !disposed.current &&
      voiceAllowed.current &&
      voiceSequence.current === sequence;
    setMessage("");
    setVoiceDraft("");
    setVoiceBusy(true);
    try {
      const mimeType =
        typeof MediaRecorder === "undefined"
          ? undefined
          : ["audio/webm", "audio/mp4"].find((type) =>
              MediaRecorder.isTypeSupported(type),
            );
      if (!navigator.mediaDevices?.getUserMedia || !mimeType) {
        setMessage(
          "Voice recording is unavailable in this browser. Please type your question.",
        );
        return;
      }
      const captured = await navigator.mediaDevices.getUserMedia({
        audio: true,
      });
      if (!current()) {
        captured.getTracks().forEach((t) => t.stop());
        return;
      }
      stream.current = captured;
      const r = new MediaRecorder(captured, { mimeType });
      recorder.current = r;
      const parts: BlobPart[] = [];
      r.ondataavailable = (e) => {
        if (e.data.size) parts.push(e.data);
      };
      r.onstop = async () => {
        captured.getTracks().forEach((t) => t.stop());
        if (!current()) return;
        if (timer.current) clearTimeout(timer.current);
        setRecording(false);
        setVoiceBusy(true);
        const controller = new AbortController();
        transcription.current = controller;
        try {
          const response = await fetch("/api/assistant/voice", {
            method: "POST",
            headers: {
              "Content-Type": mimeType,
              "X-Riway-Voice-Consent": "yes",
            },
            body: new Blob(parts, { type: mimeType }),
            signal: AbortSignal.any([
              controller.signal,
              AbortSignal.timeout(20000),
            ]),
          });
          const data = await response.json();
          if (!current() || controller.signal.aborted) return;
          if (!response.ok)
            throw new Error(
              data.error?.message ?? "Voice assistance unavailable.",
            );
          setVoiceDraft(assistantVoiceText.parse(data).text);
          setMessage(
            "Review the transcription before using it as your question.",
          );
        } catch (error) {
          if (!current()) return;
          setMessage(
            error instanceof Error
              ? error.message
              : "Transcription failed. Type your question.",
          );
        } finally {
          if (current()) setVoiceBusy(false);
          if (transcription.current === controller)
            transcription.current = null;
        }
      };
      r.start();
      setRecording(true);
      timer.current = setTimeout(() => {
        if (r.state === "recording") r.stop();
      }, 20000);
    } catch {
      if (!current()) return;
      stream.current?.getTracks().forEach((t) => t.stop());
      setRecording(false);
      setMessage(
        "Microphone access was not granted. Please type your question.",
      );
    } finally {
      if (current()) setVoiceBusy(false);
    }
  }
  function speak() {
    if (!answer) return;
    const speechSynthesis = window.speechSynthesis;
    if (!speechSynthesis || typeof SpeechSynthesisUtterance === "undefined") {
      setMessage(
        "On-device playback is unavailable. You can read the answer below.",
      );
      return;
    }
    const passages = [
      { text: answer.data.message, locale: "en" },
      ...answer.data.sources,
    ];
    const voices = speechSynthesis.getVoices();
    const localVoices = passages.map((part) => {
      const language = (part.locale ?? "en").split("-")[0].toLowerCase();
      return voices.find((v) => {
        const code = v.lang.split(/[-_]/)[0].toLowerCase();
        return (
          v.localService &&
          (code === language || (language === "fil" && code === "tl"))
        );
      });
    });
    if (localVoices.some((voice) => !voice)) {
      setMessage(
        "An on-device voice for this answer is unavailable. You can read it below.",
      );
      return;
    }
    speechSynthesis.cancel();
    passages.forEach((part, index) => {
      const speech = new SpeechSynthesisUtterance(part.text);
      speech.voice = localVoices[index] ?? null;
      if (speech.voice) {
        speech.lang = speech.voice.lang;
        speechSynthesis.speak(speech);
      }
    });
  }
  return (
    <div className="stack">
      <div className="notice">
        This assistant provides RIWAY-approved product information and private
        order status. It cannot diagnose, give medical advice or recommend
        treatment. Use RIWAY support for personal assistance. No conversation
        history is saved by this website.
      </div>
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          void ask("knowledge");
        }}
        aria-busy={busy}
      >
        <h3>Ask about products</h3>
        {shop && (
          <p>
            To shop, type “Add 2 of [product name]” or “Order [product name]”
            using its name from the catalogue. You’ll confirm payment at
            checkout.
          </p>
        )}
        <label>
          Question
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            minLength={3}
            maxLength={600}
            required
          />
        </label>
        <p className="small muted">
          Do not include health information, contact details, payment details or
          order numbers here. The response-selection provider receives only
          matching public terms and approved reference passages. Private order
          details use the separate form below.
        </p>
        <label className="check">
          <input
            type="checkbox"
            checked={consent}
            onChange={(e) => changeConsent("assistant", e.target.checked)}
            required
          />
          I agree to use the product assistant under the privacy notice.
        </label>
        <button
          className="button"
          disabled={busy || voiceBusy || recording || !consent}
        >
          Ask about products
        </button>
      </form>
      {voiceEnabled && (
        <div className="panel stack">
          <h3>Voice assistance</h3>
          <p>
            A recording of up to 20 seconds is sent to the configured OpenAI
            transcription service. Review the transcription before sending your
            question. This website does not save the recording. Provider
            retention controls are described in the privacy notice. Do not
            include personal or health information.
          </p>
          <p>
            Uncheck either consent to stop recording and cancel a pending
            transcription request. Audio already received by the provider is
            subject to its approved retention controls.
          </p>
          <label className="check">
            <input
              type="checkbox"
              checked={voiceConsent}
              onChange={(e) => changeConsent("voice", e.target.checked)}
            />
            I consent to sending this recording for transcription.
          </label>
          <button
            className="button button-outline"
            disabled={busy || voiceBusy || !voiceConsent || !consent}
            onClick={() => {
              if (recording) recorder.current?.stop();
              else void startRecording();
            }}
          >
            {recording ? "Stop recording" : "Record question"}
          </button>
          {voiceDraft && (
            <>
              <p className="content-body">{voiceDraft}</p>
              <button
                type="button"
                className="button button-outline"
                onClick={() => {
                  setQuestion(voiceDraft);
                  setVoiceDraft("");
                  setMessage("You can edit the question before submitting it.");
                }}
              >
                Use transcription
              </button>
            </>
          )}
        </div>
      )}
      <form
        className="panel stack"
        onSubmit={(e) => {
          e.preventDefault();
          void ask("order");
        }}
        aria-busy={busy}
      >
        <h3>Check your order</h3>
        <label>
          Order reference
          <input
            value={orderId}
            onChange={(e) => setOrderId(e.target.value)}
            required
            pattern="[0-9a-fA-F-]{36}"
            maxLength={36}
          />
        </label>
        <p>
          Order status comes directly from your signed-in account and is not
          sent to an AI provider.
        </p>
        <button
          className="button button-outline"
          disabled={busy || voiceBusy || recording}
        >
          Check order
        </button>
      </form>
      <p role="status" aria-live="polite">
        {busy || voiceBusy ? "Checking…" : message}
      </p>
      {answer && (
        <section className="panel stack" aria-label="Assistant answer">
          <p>{answer.data.message}</p>
          {answer.viewBag && (
            <div className="admin-actions">
              <Link className="button button-outline" href="/cart">
                View bag
              </Link>
              <Link className="button" href={assistantCheckoutPath}>
                Review checkout
              </Link>
            </div>
          )}
          {answer.data.sources.map((s) => (
            <article key={s.id}>
              <h3 lang={s.locale}>{s.title}</h3>
              <p className="content-body" lang={s.locale}>
                {s.text}
              </p>
              <Link href={s.url}>Open source</Link>
            </article>
          ))}
          <div className="admin-actions">
            <button className="button button-outline" onClick={speak}>
              Read answer aloud
            </button>
            <button
              className="button button-outline"
              onClick={() => window.speechSynthesis?.cancel()}
            >
              Stop reading
            </button>
          </div>
        </section>
      )}
      <Link className="button button-outline" href="/support?from=assistant">
        Talk to RIWAY support
      </Link>
      <Link href="/legal/privacy">Privacy notice</Link>
    </div>
  );
}
