// The editor window as the extension sees it. Its tabs are tiles and panels of the page.
import { randomUUID } from "node:crypto"
import { Disposable, EventEmitter, Selection } from "./basics.js"
import { WebviewPanel } from "./webview.js"

export class TabInputText {
    constructor(uri) {
        this.uri = uri
    }
}
export class TabInputTextDiff {
    constructor(original, modified) {
        Object.assign(this, { original, modified })
    }
}
export class TabInputWebview {
    constructor(viewType) {
        this.viewType = viewType
    }
}
export class TabInputTerminal {}

export class Window {
    panels = new Map()
    questions = new Map()
    // Tiles that are open now, for a page that is loaded anew.
    tiles = new Map()
    tabs = []
    tabsChanged = new EventEmitter()
    groupsChanged = new EventEmitter()
    visibleEditorsChanged = new EventEmitter()
    activeEditorChanged = new EventEmitter()
    selectionChanged = new EventEmitter()
    editors = new Map()
    mayAct = false
    constructor({ send, log, webUri, documents, noteSaid }) {
        Object.assign(this, { send, log, webUri, documents, noteSaid })
        const window = this
        this.group = {
            viewColumn: 1,
            isActive: true,
            get tabs() {
                return window.tabs
            },
            get activeTab() {
                return window.activeTab
            },
        }
        this.tabGroups = {
            all: [this.group],
            activeTabGroup: this.group,
            onDidChangeTabs: this.tabsChanged.event,
            onDidChangeTabGroups: this.groupsChanged.event,
            close: async tabs => {
                for (const tab of [tabs].flat()) tab.close()
                return true
            },
        }
    }
    openTab(label, input, close) {
        const tab = { label, input, group: this.group, isActive: true, isDirty: false, isPinned: false, isPreview: false, close }
        this.tabs.push(tab)
        this.activeTab = tab
        this.tabsChanged.fire({ opened: [tab], closed: [], changed: [] })
        return tab
    }
    closeTab(tab) {
        this.tabs = this.tabs.filter(other => other !== tab)
        if (this.activeTab === tab) this.activeTab = this.tabs.at(-1)
        this.tabsChanged.fire({ opened: [], closed: [tab], changed: [] })
    }
    createWebviewPanel(viewType, title) {
        const panel = new WebviewPanel(this, viewType, title)
        this.panels.set(panel.id, panel)
        panel.tab = this.openTab(title, new TabInputWebview(`mainThreadWebview-${viewType}`), () => panel.dispose())
        // The extension sets the view's HTML right after this call.
        queueMicrotask(() => this.send({ type: "opened", panel: panel.id, title, viewType, beside: this.speaker }))
        return panel
    }
}
