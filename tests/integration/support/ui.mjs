// A fake of the parts of Obsidian that the settings page and the dialogs use.

/** A DOM element with Obsidian's helpers. Only what the plugin needs. */
class FakeElement {
	children = [];
	style = {};
	value = '';
	#text = '';
	#handlers = [];

	constructor(tag, { text = '', cls = '', type } = {}) {
		Object.assign(this, { tag, cls, type });
		this.#text = text;
	}
	createEl(tag, options) {
		const child = new FakeElement(tag, options);
		this.children.push(child);
		return child;
	}
	createDiv(options) {
		return this.createEl('div', options);
	}
	createSpan(options) {
		return this.createEl('span', options);
	}
	addClass(cls) {
		this.cls += ` ${cls}`;
	}
	empty() {
		this.children = [];
		this.#text = '';
	}
	set textContent(text) {
		this.#text = text;
	}
	/** All text in here, one element per line. */
	get textContent() {
		return [this.#text, ...this.children.map((child) => child.textContent)].filter(Boolean).join('\n');
	}
	addEventListener(name, handler) {
		this.#handlers.push({ name, handler });
	}
	dispatchEvent({ type }) {
		for (const { name, handler } of this.#handlers) if (name === type) handler();
	}
	click() {
		this.dispatchEvent({ type: 'click' });
	}
	all(matches) {
		return this.children.flatMap((child) => [...(matches(child) ? [child] : []), ...child.all(matches)]);
	}
	querySelector(selector) {
		return this.all((el) => (selector.startsWith('.') ? el.cls.split(' ').includes(selector.slice(1)) : el.tag === selector))[0] ?? null;
	}
	/** The element showing exactly this text. */
	withText(text) {
		const found = this.all((el) => el.#text === text)[0];
		if (!found) throw new Error(`Not shown: ${text}`);
		return found;
	}
}

/** Text field, toggle, dropdown or button: they differ little from here. */
class Control {
	#changed = () => {};
	#clicked = () => {};
	options = {};
	disabled = false;
	constructor() {
		this.inputEl = new FakeElement('input', { type: 'text' });
	}
	setValue(value) {
		if (value === undefined || value === null) throw new Error('A control was given no value');
		this.value = value;
		return this;
	}
	getValue() {
		return this.value;
	}
	addOption(value, label) {
		this.options[value] = label;
		return this;
	}
	addOptions(options) {
		Object.assign(this.options, options);
		return this;
	}
	setButtonText(text) {
		this.text = text;
		return this;
	}
	setDisabled(disabled) {
		this.disabled = disabled;
		return this;
	}
	setIcon() {
		return this;
	}
	setTooltip() {
		return this;
	}
	setPlaceholder() {
		return this;
	}
	onChange(handler) {
		this.#changed = handler;
		return this;
	}
	onClick(handler) {
		this.#clicked = handler;
		return this;
	}
	/** As the user would. */
	async choose(value) {
		if (Object.keys(this.options).length > 0 && !(value in this.options)) throw new Error(`Not an option: ${value}`);
		this.setValue(value);
		await this.#changed(value);
	}
	async click() {
		if (this.disabled) throw new Error('Disabled');
		await this.#clicked();
	}
}

class Setting {
	controls = [];
	constructor(containerEl) {
		this.settingEl = containerEl.createDiv({ cls: 'setting-item' });
		this.settingEl.setting = this;
	}
	setName(name) {
		this.name = name;
		this.settingEl.createDiv({ text: name });
		return this;
	}
	setDesc(text) {
		this.settingEl.createDiv({ text });
		return this;
	}
	#add(tag, configure) {
		const control = new Control();
		this.controls.push(control);
		this.settingEl.createEl(tag);
		configure(control);
		return this;
	}
	addText(configure) {
		return this.#add('input', configure);
	}
	addToggle(configure) {
		return this.#add('input', configure);
	}
	addDropdown(configure) {
		return this.#add('select', configure);
	}
	addButton(configure) {
		return this.#add('button', configure);
	}
	addExtraButton(configure) {
		return this.#add('button', configure);
	}
}

/** The settings shown in an element, by name. */
export const settingsIn = (el) => new Map(el.all((child) => child.setting).map(({ setting }) => [setting.name, setting]));

export function createUi() {
	const opened = [];

	class PluginSettingTab {
		constructor(app, plugin) {
			this.app = app;
			this.plugin = plugin;
			// The settings window. Not in the published types, but it is there, and
			// hides any method of this name.
			this.setting = {};
			this.containerEl = new FakeElement('div');
		}
	}

	class Modal {
		constructor(app) {
			this.app = app;
			this.modalEl = new FakeElement('div');
			this.contentEl = this.modalEl.createDiv();
		}
		open() {
			opened.push(this);
			this.onOpen();
		}
		close() {
			this.isClosed = true;
			this.onClose();
		}
	}

	return { classes: { PluginSettingTab, Modal, Setting }, opened, commands: [], tab: undefined };
}

/**
 * Everything Obsidian 1.16.2 defines on the classes we extend, published or not.
 * Using one of these names for something else breaks us, or Obsidian.
 */
export const OBSIDIAN_MEMBERS = {
	Plugin: `_children _events _lastDataModifiedTime _loaded _onConfigFileChange _userDisabled addChild addCommand
		addRibbonIcon addSettingTab addStatusBarItem app getModifiedTime load loadCSS loadData manifest onConfigFileChange
		onUserEnable register registerBasesView registerCliHandler registerCodeMirror registerDomEvent
		registerEditorExtension registerEditorSuggest registerEvent registerExtensions registerGlobalFunc
		registerHoverLinkSource registerInstanceFunc registerInterval registerMarkdownCodeBlockProcessor
		registerMarkdownPostProcessor registerObsidianProtocolHandler registerPropertyType registerScopeEvent registerView
		removeChild removeCommand saveData settingTab unload`.split(/\s+/),
	PluginSettingTab: `app containerEl getControlBinding getControlValue getDefinitionForElement getElementForDefinition
		getSettingDefinitions id loadSettingItems name navEl refreshDomState renderTab renderedItems setControlValue
		setting settingItems update`.split(/\s+/),
	Modal: `addHeaderCopyButton animateClose animateOpen app bgEl bgOpacity canAnimate canDismiss close containerEl
		contentEl dimBackground doc getRootEl hasInitialInputFocus headerEl isAnimated isOpen modalEl onClickOutside
		onCloseCallback onEscapeKey onHistoryBack onWindowClose open scope selection setBackgroundOpacity setCloseCallback
		setContent setDimBackground setTitle shouldAnimateOpen shouldRestoreSelection titleEl win`.split(/\s+/),
};

/** Names that our class defines although Obsidian uses them. */
export function clashes(object, base, members) {
	const inherited = new Set(Object.keys(base));
	const own = [...Object.keys(object).filter((name) => !inherited.has(name)), ...Object.getOwnPropertyNames(Object.getPrototypeOf(object))];
	return own.filter((name) => members.includes(name));
}
