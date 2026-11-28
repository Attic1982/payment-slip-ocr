import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('electron', {
    analyzeImage: (image: string) => ipcRenderer.invoke('analyze-image', image),
    onOpenFile: (callback: (fileData: { name: string; content: Uint8Array }) => void) =>
        ipcRenderer.on('open-file', (_event, value) => callback(value)),
    saveServiceKey: (jsonText: string) => ipcRenderer.invoke('save-service-key', jsonText),
    checkServiceKey: () => ipcRenderer.invoke('check-service-key'),
    getModelName: () => ipcRenderer.invoke('get-model-name'),
    saveModelName: (modelName: string) => ipcRenderer.invoke('save-model-name', modelName),
});
