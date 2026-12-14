const GRAPH_BASE_URL = "https://graph.facebook.com";

function graphVersion(): string {
  const version = process.env.FB_GRAPH_API_VERSION || "v26.0";
  if (!/^v\d+\.\d+$/.test(version)) {
    throw new Error("Invalid FB_GRAPH_API_VERSION configuration");
  }
  return version;
}

async function postGraphMessage(path: string, body: Record<string, unknown>): Promise<void> {
  const accessToken = process.env.FB_PAGE_ACCESS_TOKEN;
  if (!accessToken) throw new Error("FB_PAGE_ACCESS_TOKEN is not configured");

  // Keep the page token out of URLs, proxies, and access logs.
  const url = new URL(`${GRAPH_BASE_URL}/${graphVersion()}/${path}`);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });

    if (!response.ok) {
      let providerError: any = null;
      try {
        const body = await response.json() as { error?: unknown };
        providerError = body?.error || null;
      } catch {
        // Some provider failures do not return JSON.
      }
      console.error("Facebook Graph API request failed", {
        status: response.status,
        code: providerError?.code,
        subcode: providerError?.error_subcode,
        type: providerError?.type,
        message: typeof providerError?.message === "string"
          ? providerError.message.slice(0, 300)
          : undefined,
      });
      throw new Error(`Facebook Graph API request failed with status ${response.status}`);
    }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Facebook Graph API")) throw error;
    throw new Error("Facebook Graph API request failed");
  }
}

export async function sendMessengerText(recipientId: string, message: string): Promise<void> {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(recipientId)) {
    throw new Error("Invalid Messenger recipient identifier");
  }
  await postGraphMessage("me/messages", {
    recipient: { id: recipientId },
    messaging_type: "RESPONSE",
    message: { text: message },
  });
}

export async function replyToFacebookComment(commentId: string, message: string): Promise<void> {
  if (!/^[A-Za-z0-9._:-]{1,200}$/.test(commentId)) {
    throw new Error("Invalid Facebook comment identifier");
  }
  await postGraphMessage(`${encodeURIComponent(commentId)}/comments`, { message });
}
