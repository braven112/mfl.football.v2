type MdModule = { Content: (props: Record<string, unknown>) => unknown };

const CONSTITUTIONS = import.meta.glob<MdModule>('../../data/*/constitution.md', { eager: true });

/** A league's rulebook as an Astro component, or undefined when it has none. */
export const rulebookContent = (league: { dataPath: string }): MdModule['Content'] | undefined =>
  (CONSTITUTIONS as Record<string, MdModule | undefined>)[`../../${league.dataPath}/constitution.md`]?.Content;
