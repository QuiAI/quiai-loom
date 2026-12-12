// Bound UI reads only. A late bridge response must never replay a write.
export async function desktopRead<T>(read: Promise<T>, message: string, timeout = 6000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([read, new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), timeout);
    })]);
  } finally {
    clearTimeout(timer);
  }
}
