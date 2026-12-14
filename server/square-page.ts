// This function runs only on the isolated, nonce-protected Square SDK page.
function squareBrowserClient() {
  const config = JSON.parse(
    document.getElementById("payment-config")!.textContent!,
  );
  const finish = () => {
    if (window.parent !== window)
      window.parent.postMessage(
        { type: "cafe-payment", checkoutId: config.checkoutId },
        location.origin,
      );
    else location.assign(config.returnUrl);
  };
  const status = document.getElementById("status")!;
  const button = document.getElementById("submit") as HTMLButtonElement;
  const back = document.getElementById("back") as HTMLAnchorElement;
  const cancel = document.getElementById("cancel") as HTMLButtonElement | null;
  cancel?.addEventListener("click", async () => {
    cancel.disabled = true;
    try {
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ cancel: true }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Cancellation is still processing.");
      finish();
    } catch (error) {
      status.textContent = (error as Error).message;
      cancel.disabled = false;
    }
  });
  back.href = config.returnUrl;
  if (window.parent !== window) back.hidden = true;
  let instrument: any;
  let busy = false;
  const act = async () => {
    if (busy) return;
    const consent = document.getElementById(
      "consent",
    ) as HTMLInputElement | null;
    if (config.purpose === "save" && !consent?.checked) {
      status.textContent = "Please confirm you want to save this card.";
      return;
    }
    busy = true;
    button.disabled = true;
    status.textContent = "Please wait…";
    try {
      const name =
        (
          document.getElementById("cardholder") as HTMLInputElement | null
        )?.value.trim() || config.name;
      const details: any = {
        intent: config.purpose === "save" ? "STORE" : "CHARGE",
        customerInitiated: true,
        sellerKeyedIn: false,
        billingContact: { givenName: name, email: config.email },
      };
      if (config.purpose !== "save") {
        details.amount = config.amount;
        details.currencyCode = config.currency;
      }
      const token =
        config.method === "card"
          ? await instrument.tokenize(details, config.cardId)
          : await instrument.tokenize();
      if (token.status !== "OK")
        throw new Error(
          "Payment verification did not complete. Check the details or try another method.",
        );
      const response = await fetch(location.pathname, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sourceId: token.token,
          name,
          consent: !!consent?.checked,
        }),
      });
      const result = await response.json();
      if (!response.ok)
        throw new Error(result.error || "Unable to complete this request.");
      if (config.purpose === "save") {
        status.textContent =
          "Card saved successfully. Return to the app to view your saved cards.";
        button.hidden = true;
      } else if (result.status === "fulfilled") finish();
      else {
        status.textContent =
          "Payment is processing. Return to the app to check its status.";
        button.hidden = true;
      }
    } catch (error) {
      status.textContent = (error as Error).message;
    } finally {
      busy = false;
      button.disabled = false;
    }
  };
  (async () => {
    try {
      const payments = (window as any).Square.payments(
        config.applicationId,
        config.locationId,
      );
      if (config.method === "card") {
        instrument = await payments.card();
        if (config.purpose === "save" || config.guest)
          await instrument.attach("#card-container");
      } else {
        const request = payments.paymentRequest({
          countryCode: config.country,
          currencyCode: config.currency,
          total: { amount: config.amount, label: "Order total" },
        });
        if (config.method === "apple-pay")
          instrument = await payments.applePay(request);
        else {
          instrument = await payments.googlePay(request);
          await instrument.attach("#wallet-container");
          document
            .getElementById("wallet-container")!
            .addEventListener("click", () => void act());
          button.hidden = true;
        }
      }
      button.disabled = false;
      status.textContent = "";
      button.addEventListener("click", () => void act());
    } catch {
      status.textContent =
        "This payment method is not available on this device or Square connection. Return to the app to choose another method.";
    }
  })();
}

export const squareClientScript = () =>
  `(${squareBrowserClient.toString()})();`;

export function squarePage(config: Record<string, unknown>, nonce: string) {
  const sdk =
    config.environment === "production"
      ? "https://web.squarecdn.com"
      : "https://sandbox.web.squarecdn.com";
  const json = JSON.stringify(config).replace(/</g, "\\u003c");
  const save = config.purpose === "save";
  const title = save
    ? "Save card securely"
    : config.method === "apple-pay"
      ? "Apple Pay"
      : config.method === "google-pay"
        ? "Google Pay"
        : config.guest
          ? "Pay by card"
          : "Pay with saved card";
  return {
    csp: `default-src 'none'; script-src 'self' 'nonce-${nonce}' ${sdk} https://pay.google.com; frame-src ${sdk} https://pay.google.com; connect-src 'self' ${sdk} https://pci-connect.squareup.com https://pci-connect.squareupsandbox.com https://o160250.ingest.sentry.io https://pay.google.com; style-src 'unsafe-inline' ${sdk}; font-src https://square-fonts-production-f.squarecdn.com https://d1g145x70srn7h.cloudfront.net; img-src data: ${sdk} https://pay.google.com https://www.gstatic.com; base-uri 'none'; form-action 'self'; frame-ancestors 'self'`,
    html: `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><script src="${sdk}/v1/square.js" nonce="${nonce}"></script><style>body{font:16px Arial,sans-serif;max-width:440px;margin:40px auto;padding:20px;color:#111}button,a{display:block;padding:14px;border:1px solid #222;border-radius:8px;text-align:center;margin:16px 0;background:#000;color:white;text-decoration:none}button{width:100%;cursor:pointer}button:disabled{opacity:.4}label{display:block;margin:16px 0}input[type=text]{display:block;box-sizing:border-box;width:100%;padding:12px;margin-top:8px;border:1px solid #888;border-radius:8px}#status{line-height:1.5}</style></head><body><h1>${title}</h1>${save ? '<label>Name on card<input id="cardholder" type="text" maxlength="120" autocomplete="cc-name"></label><div id="card-container"></div><label><input id="consent" type="checkbox"> I agree to save this card with Square for future cafe payments.</label>' : config.guest && config.method === "card" ? '<div id="card-container"></div><p>Your card details are securely processed by Square and are not saved.</p>' : "<p>Complete payment using the method selected in the app.</p>"}<div id="wallet-container"></div><button id="submit" disabled>${save ? "Save card" : "Pay now"}</button>${save ? "" : '<button id="cancel">Cancel payment</button>'}<p id="status" role="status">Loading secure payment form…</p><a id="back">Return to app</a><script id="payment-config" type="application/json" nonce="${nonce}">${json}</script><script src="../client.js" nonce="${nonce}"></script></body></html>`,
  };
}
