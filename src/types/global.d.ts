export { };

declare global {
    interface Window {
        electron: {
            analyzeImage: (image: string) => Promise<any>;
            onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) => void;
            saveServiceKey: (jsonText: string) => Promise<{ success: boolean; error?: string }>;
            checkServiceKey: () => Promise<boolean>;
            getModelName: () => Promise<string>;
            saveModelName: (modelName: string) => Promise<{ success: boolean; error?: string }>;
        };
    }
}
