import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { Check } from "lucide-react";
import { api } from "../lib/api";
import { AuthBackground } from "../components/AuthBackground";

interface SharePayload {
  title: string;
  username: string;
  url: string;
  secret: string | null;
}

export function SharePage() {
  const { token } = useParams();
  const [data, setData] = useState<SharePayload | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const [branding, setBranding] = useState<{ background: string } | null>(null);

  useEffect(() => {
    api<{ background: string }>("/api/login-branding")
      .then(setBranding)
      .catch(() => setBranding(null));
  }, []);

  useEffect(() => {
    fetch(`/api/vault/share/${token}/`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.detail || "Failed");
        setData(body);
      })
      .catch((e) => setError(e.message));
  }, [token]);

  return (
    <AuthBackground background={branding?.background}>
      <div className="w-full max-w-md rounded-lg border border-surface-border bg-surface p-6 shadow-popover">
        <div className="mb-4 font-semibold">IT-Adhesive SafeShare</div>
        {error ? (
          <div className="rounded-md border border-danger-border bg-danger-bg p-3 text-sm text-danger-fg">{error}</div>
        ) : !data ? (
          <div className="text-sm text-ink-muted">Revealing…</div>
        ) : (
          <div className="space-y-3 text-sm">
            <div>
              <div className="text-xs text-ink-faint">Item</div>
              <div className="font-medium">{data.title}</div>
            </div>
            {data.username && (
              <div>
                <div className="text-xs text-ink-faint">Username</div>
                <div className="font-mono text-xs">{data.username}</div>
              </div>
            )}
            {data.url && (
              <div>
                <div className="text-xs text-ink-faint">URL</div>
                <a className="text-primary-600 hover:underline" href={data.url} target="_blank" rel="noreferrer">{data.url}</a>
              </div>
            )}
            <div>
              <div className="text-xs text-ink-faint">Secret</div>
              {data.secret ? (
                <div className="flex items-center gap-2">
                  <code className="rounded bg-surface-muted px-2 py-1 font-mono text-xs">{data.secret}</code>
                  <button
                    className="text-xs text-primary-600 hover:underline"
                    onClick={() => {
                      navigator.clipboard
                        ?.writeText(data.secret!)
                        .then(() => { setCopied(true); setCopyFailed(false); })
                        .catch(() => setCopyFailed(true));
                    }}
                  >
                    {copied ? <><Check className="mr-1 inline h-3.5 w-3.5" />copied</> : "copy"}
                  </button>
                  {copyFailed && <span className="text-xs text-danger-fg">Copy failed — select and copy manually.</span>}
                </div>
              ) : (
                <div className="text-ink-faint">No secret stored.</div>
              )}
            </div>
            <p className="border-t border-surface-border pt-3 text-xs text-ink-faint">
              This link is view-limited and expires automatically. This view has been recorded in the audit log.
            </p>
          </div>
        )}
      </div>
    </AuthBackground>
  );
}
