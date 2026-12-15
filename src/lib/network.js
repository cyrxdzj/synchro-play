export function isValidIPv4(value) {
    const text = String(value ?? '').trim();
    const parts = text.split('.');
    if (parts.length !== 4) return false;
    return parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) >= 0 && Number(part) <= 255);
}
