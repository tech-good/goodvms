"use client";

import { useActionState, useId, useState } from "react";
import type { FormState } from "@/access/define";

type Action = (s: FormState, d: FormData) => Promise<FormState>;
type Labels = { question: string; great: string; ok: string; notGreat: string; comment: string; commentHint: string; sendComment: string; working: string };

/**
 * ENG-3: three buttons, one tap to send. A button, not the email's link,
 * records the rating: mail scanners open links. Then, optionally, a comment,
 * sent with the same rating.
 */
export function FeedbackForm({ action, token, current, labels }: { action: Action; token: string; current: string | null; labels: Labels }) {
  const [rated, rate, rating] = useActionState(action, {});
  const [commented, comment, commenting] = useActionState(action, {});
  const [chosen, setChosen] = useState<string | null>(current);
  const id = useId();
  const choices = [
    { value: "great", label: labels.great, face: "😀" },
    { value: "ok", label: labels.ok, face: "🙂" },
    { value: "not-great", label: labels.notGreat, face: "🙁" },
  ];

  if (commented.ok) {
    return (
      <p role="status" className="rounded-md bg-ok-soft px-3 py-2 text-lg font-medium">
        {String(commented.data?.notice ?? "")}
      </p>
    );
  }
  if (rated.ok && chosen) {
    return (
      <div className="flex flex-col gap-5">
        <p role="status" className="rounded-md bg-ok-soft px-3 py-2 text-lg font-medium">
          {String(rated.data?.notice ?? "")}
        </p>
        <form action={comment} className="flex flex-col gap-3">
          {commented.message ? (
            <p role="alert" className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-danger">
              {commented.message}
            </p>
          ) : null}
          <input type="hidden" name="token" value={token} />
          <input type="hidden" name="rating" value={chosen} />
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-comment`} className="font-medium">
              {labels.comment}
            </label>
            <span id={`${id}-hint`} className="text-sm text-muted">
              {labels.commentHint}
            </span>
            <textarea id={`${id}-comment`} name="comment" rows={3} maxLength={1000} required aria-describedby={`${id}-hint`} className="w-full rounded-md border border-line bg-surface px-3 py-2" />
          </div>
          <div>
            <button type="submit" disabled={commenting} className="rounded-md bg-accent px-4 py-2 font-medium text-accent-ink disabled:opacity-60">
              {commenting ? labels.working : labels.sendComment}
            </button>
          </div>
        </form>
      </div>
    );
  }
  return (
    <form action={rate} className="flex flex-col gap-5">
      {rated.message ? (
        <p role="alert" className="rounded-md border border-danger bg-danger-soft px-3 py-2 text-danger">
          {rated.message}
        </p>
      ) : null}
      <input type="hidden" name="token" value={token} />
      <fieldset className="flex flex-col gap-3">
        {/* The page's heading asks the question; this names the group for screen readers. */}
        <legend className="sr-only">{labels.question}</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {choices.map((c) => (
            <button
              key={c.value}
              type="submit"
              name="rating"
              value={c.value}
              disabled={rating}
              onClick={() => setChosen(c.value)}
              aria-pressed={current === c.value}
              className="flex flex-col items-center gap-1 rounded-lg border-2 border-accent bg-surface px-4 py-4 text-lg font-semibold text-accent disabled:opacity-60 aria-pressed:bg-accent aria-pressed:text-accent-ink"
            >
              <span aria-hidden="true" className="text-3xl">
                {c.face}
              </span>
              {c.label}
            </button>
          ))}
        </div>
      </fieldset>
      {rating ? <p className="text-muted">{labels.working}</p> : null}
    </form>
  );
}
