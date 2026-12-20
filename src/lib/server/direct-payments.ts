import { pbGetOne, PbRequestError } from "./pocketbase";

export type DirectPayment = {
  id: string;
  amount_toman: number;
  status: "pending" | "paid" | "failed";
  zibal_track_id?: string;
  zibal_ref_number?: string;
};

export const validCode = (code: string) => /^[a-z0-9]{10,32}$/i.test(code);
export const validTrack = (track: string) => /^(?:\d{1,20}|mock-[a-z0-9]{10,32}-[a-f0-9]{8})$/i.test(track);

export async function getDirectPayment(code: string): Promise<DirectPayment | null> {
  if (!validCode(code)) return null;
  try {
    return await pbGetOne<DirectPayment>("direct_payments", code);
  } catch (error) {
    if (error instanceof PbRequestError && error.status === 404) return null;
    throw error;
  }
}
