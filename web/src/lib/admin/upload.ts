import { connectStorageEmulator, getDownloadURL, getStorage, ref as storageRef, uploadBytes } from 'firebase/storage'
import { DEMO_ID } from '@/lib/demo/store'
import { emulatorPort, firebaseApp, NAMESPACE, useEmulators } from '@/firebase'

// Storage is only used here, so it loads with Manage rather than for everyone.
const storage = getStorage(firebaseApp)
if (useEmulators) connectStorageEmulator(storage, window.location.hostname || 'localhost', emulatorPort(9199))
// Give up on a dead connection after two minutes rather than the default ten.
storage.maxUploadRetryTime = 2 * 60 * 1000
const bucketRef = (path: string) => storageRef(storage, `${NAMESPACE}/${path}`)

// Uploads for Manage: competition images, judge photos and linked files,
// judges' sheets, and organisations' logos and files.
// The storage rules cap images at 244 KB and links at 976 KB, so photos
// are shrunk on the device first (people pick 4 MB phone pictures). Names
// get the competition and a timestamp, so two competitions' "logo.png"
// never overwrite each other.

export type UploadFolder = 'info' | 'staff' | 'links'

const IMAGE_LIMIT = 240 * 1024
const LINK_LIMIT = 970 * 1024

const slug = (name: string) =>
  name
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'file'

function loadImage(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const img = new Image()
    img.onload = () => {
      URL.revokeObjectURL(url)
      resolve(img)
    }
    img.onerror = () => {
      URL.revokeObjectURL(url)
      reject(new Error('That file isn’t an image this device can read.'))
    }
    img.src = url
  })
}

function toBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

/** Shrink an image until it fits under the size limit. Keeps transparency (WebP or PNG). */
export async function shrinkImage(file: File, limit = IMAGE_LIMIT): Promise<Blob> {
  if (file.size <= limit && /^image\/(jpeg|png|webp|gif)$/.test(file.type)) return file
  const img = await loadImage(file)
  let maxSide = 1600
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(img.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(img.naturalHeight * scale))
    canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height)
    for (const quality of [0.86, 0.76, 0.66]) {
      // WebP keeps logos' transparent backgrounds; fall back to JPEG where
      // the browser can't encode WebP (it hands back a PNG instead).
      const webp = await toBlob(canvas, 'image/webp', quality)
      const blob = webp?.type === 'image/webp' ? webp : await toBlob(canvas, 'image/jpeg', quality)
      if (blob && blob.size <= limit) return blob
    }
    maxSide = Math.round(maxSide * 0.75)
  }
  throw new Error('That image is too detailed to shrink enough. Try a smaller one.')
}

/** Whose file it is: a competition's (the default) or an organisation's. */
export type UploadOwner = 'competitions' | 'organisations'

const extension = (blob: Blob) => (blob.type === 'application/pdf' ? 'pdf' : (blob.type.split('/')[1] ?? 'bin').replace('jpeg', 'jpg'))

/** The demo competition's pictures stay in this browser with the rest of it, as part of their own address. */
const inline = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result as string)
    reader.onerror = () => reject(new Error('That file couldn’t be read. Try another.'))
    reader.readAsDataURL(blob)
  })

async function put(folder: UploadFolder, ownerId: string, name: string, blob: Blob, owner: UploadOwner = 'competitions'): Promise<string> {
  if (ownerId === DEMO_ID) return inline(blob)
  return send(`${owner}/${folder}/${ownerId}-${Date.now()}-${slug(name)}.${extension(blob)}`, blob)
}

async function send(path: string, blob: Blob): Promise<string> {
  const ref = bucketRef(path)
  try {
    // Every upload gets a new name, so devices can keep a file for good.
    await uploadBytes(ref, blob, { contentType: blob.type, cacheControl: 'public, max-age=31536000, immutable' })
    return await getDownloadURL(ref)
  } catch (e) {
    // Storage's own messages are for developers ("storage/unknown…").
    console.warn('[admin] upload failed', e)
    if ((e as { code?: string }).code === 'storage/unauthorized') throw e
    throw new Error('That file didn’t upload. Check your connection and try again.')
  }
}

/** Upload an image (shrunk to fit) and return its public URL. */
export async function uploadImage(file: File, folder: UploadFolder, ownerId: string, owner: UploadOwner = 'competitions'): Promise<string> {
  if (!file.type.startsWith('image/')) throw new Error('Choose an image (JPEG, PNG, or WebP).')
  const blob = await shrinkImage(file)
  return put(folder, ownerId, file.name, blob, owner)
}

/** Upload a PDF or image for a competition link and return its URL. */
export async function uploadLinkFile(file: File, ownerId: string, owner: UploadOwner = 'competitions'): Promise<string> {
  // (Browsers won't open a file kept as an address, so there'd be nothing to see.)
  if (ownerId === DEMO_ID) throw new Error('The demo can’t keep files, but a real competition can. Add a link here instead.')
  if (file.type.startsWith('image/')) {
    const blob = await shrinkImage(file, LINK_LIMIT)
    return put('links', ownerId, file.name, blob, owner)
  }
  if (file.type !== 'application/pdf') throw new Error('Choose a PDF or an image.')
  if (file.size > LINK_LIMIT) throw new Error('That PDF is over 950 KB. Try exporting a smaller one.')
  return put('links', ownerId, file.name, file, owner)
}

/**
 * Upload a page of a judges' sheet (already made small: lib/admin/sheetImage).
 * Each competition's sheets share a folder, so deleting a competition can
 * clear them all; `path` is what the function deletes when the page goes.
 */
export async function uploadSheetPage(blob: Blob, competitionId: string): Promise<{ url: string; path: string }> {
  const path = `competitions/sheets/${competitionId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extension(blob)}`
  return { url: competitionId === DEMO_ID ? await inline(blob) : await send(path, blob), path }
}
