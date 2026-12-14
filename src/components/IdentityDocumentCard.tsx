import { useRef, useState, type ChangeEvent } from "react";
import {
  attachApplicationIdentityDocument,
  type Application,
} from "../firebase/membership";
import { memberFileError, uploadMemberFile } from "../firebase/memberStorage";

const allowedTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
  "application/pdf",
];

export default function IdentityDocumentCard({
  application,
}: {
  application: Application;
}) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [attached, setAttached] = useState(false);

  const openForReview =
    application.status === "pending" || application.status === "under_review";
  const hasDocument = attached || Boolean(application.identityDocumentKey);

  if (!openForReview && !hasDocument) return null;

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";

    if (!file || busy) return;

    if (!allowedTypes.includes(file.type)) {
      setError("Choose a JPG, PNG or WEBP image, or a PDF.");
      return;
    }

    if (file.size > 10 * 1024 * 1024) {
      setError("Your document must be 10 MB or smaller.");
      return;
    }

    setError("");
    setBusy(true);

    try {
      const key = await uploadMemberFile("identity", file);
      await attachApplicationIdentityDocument(key);
      setAttached(true);
    } catch (caught) {
      setError(memberFileError(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mt-6 rounded-2xl border border-slate-200 bg-[#fafcfb] p-5">
      <h3 className="font-black text-[#063b25]">Proof of identity</h3>

      {hasDocument ? (
        <p className="mt-2 text-sm leading-7 text-slate-600">
          Your proof of identity is attached to this application.
        </p>
      ) : (
        <>
          <p className="mt-2 max-w-2xl text-sm leading-7 text-slate-600">
            This application does not have a proof-of-identity document yet.
            Add a clear image or PDF of a valid government-issued ID so ASBESOC
            can complete the review.
          </p>

          <button
            type="button"
            disabled={busy}
            onClick={() => input.current?.click()}
            className="mt-4 inline-flex min-h-11 items-center justify-center rounded-xl bg-[#063b25] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#0a5133] disabled:cursor-not-allowed disabled:opacity-60"
          >
            {busy ? "Uploading..." : "Upload document"}
          </button>

          <input
            ref={input}
            type="file"
            accept="image/jpeg,image/png,image/webp,application/pdf"
            onChange={choose}
            className="sr-only"
          />
        </>
      )}

      {error && (
        <p role="alert" className="mt-3 text-sm font-semibold text-rose-700">
          {error}
        </p>
      )}
    </div>
  );
}
