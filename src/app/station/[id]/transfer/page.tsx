import { MovesView } from "../moves/view";

export default async function Page({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const [{ id }, sp] = await Promise.all([params, searchParams]);
  return <MovesView id={id} kind="transfer" sp={sp} />;
}
