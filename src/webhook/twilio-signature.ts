import twilio from "twilio";

export interface TwilioSigningSecrets {
  authToken: string;
  sharedKeySecret: string | undefined;
}

export interface SignedTwilioRequest {
  signature: string | undefined;
  signatureSettings: string | undefined;
  url: string;
  params: Record<string, string>;
}

export function isValidTwilioSignature(secrets: TwilioSigningSecrets, request: SignedTwilioRequest): boolean {
  if (!request.signature) return false;
  if (request.signatureSettings) {
    if (!secrets.sharedKeySecret) return false;
    const algorithm = twilio.getSignatureAlgorithm(request.signatureSettings);
    return twilio.validateRequest(secrets.sharedKeySecret, request.signature, request.url, request.params, algorithm);
  }
  return twilio.validateRequest(secrets.authToken, request.signature, request.url, request.params);
}
