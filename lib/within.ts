/** The answer if it comes in time, and `otherwise` if it is late or fails. For what must never hold up something else. */
export async function within<T>(ms: number, answer: Promise<T>, otherwise: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((done) => { timer = setTimeout(() => done(otherwise), ms); });
  return Promise.race([answer.catch(() => otherwise), late]).finally(() => clearTimeout(timer));
}
