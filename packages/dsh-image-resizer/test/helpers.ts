export function imageFile(
  type = 'image/png',
  name = 'screen.png',
  lastModified = 123,
): File {
  return new File([new Uint8Array([1, 2, 3])], name, { type, lastModified })
}
