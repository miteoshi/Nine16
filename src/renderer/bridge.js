/** Calls the main process and turns its error replies back into errors. */
export async function call(name, ...args) {
  const reply = await window.bridge[name](...args)
  if (reply.error) throw Object.assign(new Error(reply.error), { code: reply.code, cancelled: reply.cancelled })
  return reply.value
}
