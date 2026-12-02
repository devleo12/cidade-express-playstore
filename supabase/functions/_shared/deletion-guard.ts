/** No storage or logging of credentials. Pure request validation for the destructive endpoint. */
export function validateDeletionRequest(body: Record<string, unknown>) {
  if (body.confirmation !== "EXCLUIR MINHA CONTA") return false;
  if (
    typeof body.captchaToken !== "string" ||
    body.captchaToken.length < 10 ||
    body.captchaToken.length > 4096
  )
    return false;
  if (body.action === "verify")
    return (
      typeof body.password === "string" &&
      body.password.length > 0 &&
      body.password.length <= 1024
    );
  return (
    body.action === "delete" &&
    typeof body.proof === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      body.proof,
    )
  );
}
export function acceptedCaptcha(
  result: { success?: boolean; hostname?: string; action?: string },
  allowed: string[],
) {
  return (
    result.success === true &&
    result.action === "reauth" &&
    !!result.hostname &&
    allowed.includes(result.hostname)
  );
}
