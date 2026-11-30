import { handler, ok, authorizeRead } from '@/lib/api'
import { PLACI_PROGRAM_LIST } from '@/lib/cargo/placi'

/**
 * GET /api/placi/programs · the four PLACI/ACI programs with their full
 * required data-element checklists, filing timelines and response artefacts.
 * This is the machine-readable "elements register" for the compliance module.
 */
export async function GET(req: Request) {
  return handler(async () => {
    await authorizeRead(req, 'awb.read')
    return ok({ programs: PLACI_PROGRAM_LIST })
  })
}
