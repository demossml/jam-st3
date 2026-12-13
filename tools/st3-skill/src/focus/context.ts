type IObject = {
  provenance?: { codeRefs?: string[] };
  text?: string;
};

export type ICodeContext = {
  codeRefs: string[];
  tests: string[];
  contracts: string[];
};

const looksTest = (path: string) => /(^|\/)(tests?|__tests__)\//.test(path) || /\.(test|spec)\.[tj]sx?$/.test(path);
const looksContract = (path: string) =>
  /(^|\/)(protocol|types|contracts|schema)(\/|\.)/i.test(path) ||
  path.endsWith(".d.ts");

export const collectCodeContext = (objects: IObject[]): ICodeContext => {
  const codeRefs = [
    ...new Set(objects.flatMap(object => object.provenance?.codeRefs ?? [])),
  ];
  return {
    codeRefs,
    tests: codeRefs.filter(looksTest),
    contracts: codeRefs.filter(looksContract),
  };
};
