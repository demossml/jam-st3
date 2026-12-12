import { BoardHttpError } from "./errors";

export type IDocSummary = { id: string; role?: string };

export const listDocs = async (
  api: string,
  fetchImpl: typeof fetch = fetch,
): Promise<IDocSummary[]> => {
  const response = await fetchImpl(`${api}/api/docs`);
  if (!response.ok) {
    throw new BoardHttpError(
      `list docs failed with ${response.status}`,
      response.status,
    );
  }
  const body = (await response.json()) as { docs?: IDocSummary[] };
  return body.docs ?? [];
};
