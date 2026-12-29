// BlockSuite publishes TypeScript *sources* that do not pass this repo's strict settings; type-checking sees only this shim
// (tsconfig `paths`), the bundler uses the real packages. blocksuite.ts is the single importer.
export const getInternalStoreExtensions: () => unknown[];
export const getInternalViewExtensions: () => unknown[];
export const StoreExtensionManager: new (providers: unknown[]) => { get(scope: string): unknown[] };
export const ViewExtensionManager: new (providers: unknown[]) => { get(scope: string): unknown[] };
export const BlockStdScope: new (o: { store: unknown; extensions: unknown[] }) => { render(): HTMLElement; unmount(): void; get(id: unknown): any };
export const TestWorkspace: new (o: { id: string }) => any;
export const GfxControllerIdentifier: any;
export const DefaultTool: any;
export const BrushTool: any;
export const EraserTool: any;
export const PanTool: any;
export const TextTool: any;
