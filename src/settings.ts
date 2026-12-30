import { Modal, Notice, Platform, PluginSettingTab, Setting, type App } from 'obsidian';
import { getBaiduAuthorizationUrl } from './baidu/auth.ts';
import { openExternalUrl } from './open-external.ts';
import { confirmAction, copyText } from './platform.ts';
import type DualCloudSyncPlugin from './main.ts';
import { SYNC_MODES, isSyncMode } from './sync-modes.ts';
import type { ProviderId } from './types.ts';

const BAIDU_CONSOLE_URL = 'https://pan.baidu.com/union';

export class DualCloudSyncSettingTab extends PluginSettingTab {
  constructor(app: App, private readonly plugin: DualCloudSyncPlugin) {
    super(app, plugin);
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    containerEl.createEl('h2', { text: 'Dual Cloud Sync · 双云同步' });
    containerEl.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '选择百度网盘或夸克网盘作为同步后端。云端以真实目录与文件保存笔记，可脱离 Obsidian 直接使用；两套后端的同步基线彼此隔离，请先在独立测试库完成首次同步验证。',
    });

    this.addProviderSection();
    if (this.plugin.settings.provider === 'baidu') this.addBaiduSection();
    else this.addQuarkSection();
    this.addCommonSection();
    this.addStatusSection();
    if (this.plugin.settings.provider === 'baidu') this.addPairingSection();
  }

  private addProviderSection(): void {
    new Setting(this.containerEl)
      .setName('云盘后端')
      .setDesc('同一知识库的所有设备必须选择相同后端与相同云端目录。')
      .addDropdown((dropdown) => dropdown
        .addOption('baidu', '百度网盘（官方 OpenAPI）')
        .addOption('quark', '夸克网盘（Web API）')
        .setValue(this.plugin.settings.provider)
        .onChange(async (value) => {
          this.plugin.settings.provider = value as ProviderId;
          await this.plugin.saveSettings();
          // Rebuild the settings pane after the dropdown's change event finishes;
          // detaching the select mid-event can crash some mobile/Electron WebViews.
          setTimeout(() => this.display(), 0);
        }));
  }

  private addBaiduSection(): void {
    const card = this.containerEl.createDiv('dual-cloud-sync-setting-card');
    card.createEl('h3', { text: '百度网盘授权' });
    card.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '需在百度开放平台创建个人开发者应用并开通 basic, netdisk 权限：https://pan.baidu.com/union/console/applist。AppSecret 与令牌保存在本机 SecretStorage。',
    });

    new Setting(card)
      .setName('AppKey')
      .addText((text) => text
        .setPlaceholder('百度开放平台 AppKey')
        .setValue(this.plugin.settings.baidu.appKey)
        .onChange(async (value) => {
          this.plugin.settings.baidu.appKey = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(card)
      .setName('AppSecret')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('百度开放平台 SecretKey')
          .setValue(this.plugin.credentials.getBaiduSecret())
          .onChange(async (value) => {
            await this.plugin.credentials.setBaiduSecret(value.trim());
          });
      });

    new Setting(card)
      .setName('1. 打开网页授权并兑换')
      .setDesc('在弹窗中填写 AppKey / AppSecret 并打开百度官方授权页（同时显示可复制的网页地址）；登录同意后粘贴页面给出的 Code，自动兑换并保存 Token。')
      .addButton((button) => button
        .setButtonText('打开授权网页')
        .setCta()
        .onClick(() => {
          new BaiduAuthModal(this.app, this.plugin, () => this.display()).open();
        }));

    let code = '';
    new Setting(card)
      .setName('2. 备用：手动兑换 Token')
      .setDesc('若浏览器跳转或弹窗不可用，可在此直接粘贴授权码 Code 完成兑换。')
      .addText((text) => text
        .setPlaceholder('粘贴授权码 Code')
        .setValue(code)
        .onChange((value) => { code = value.trim(); }))
      .addButton((button) => button
        .setButtonText('确认授权')
        .onClick(async () => {
          try {
            await this.plugin.connectBaidu(code);
            new Notice('百度网盘授权成功');
            this.display();
          } catch (error) {
            new Notice(`百度授权失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }));

    new Setting(card)
      .setName('测试连接')
      .addButton((button) => button
        .setButtonText('测试')
        .onClick(async () => {
          button.setDisabled(true).setButtonText('测试中…');
          try {
            const info = await this.plugin.testConnection();
            new Notice(`连接成功：${info.displayName ?? info.accountId ?? '百度网盘'}`);
          } catch (error) {
            new Notice(`连接失败：${error instanceof Error ? error.message : String(error)}`);
          } finally {
            button.setDisabled(false).setButtonText('测试');
          }
        }));

    new Setting(card)
      .setName('网盘端根目录')
      .setDesc('为当前知识库指定专用目录，不同知识库必须使用不同目录。百度开放平台应用只能读写 /apps/<开放平台应用名称>/ 下的目录，请把它填进去（例如 /apps/obsidian-dual-sync）。')
      .addText((text) => text
        .setPlaceholder('/apps/obsidian-dual-sync')
        .setValue(this.plugin.settings.baidu.remoteBasePath)
        .onChange(async (value) => {
          this.plugin.settings.baidu.remoteBasePath = value.trim();
          await this.plugin.saveSettings();
        }));
  }

  private addQuarkSection(): void {
    const card = this.containerEl.createDiv('dual-cloud-sync-setting-card');
    card.createEl('h3', { text: '夸克网盘授权' });
    card.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '夸克使用非官方 Web API，接口与登录方式可能变动。会话 Cookie 仅保存在本机 SecretStorage，仅发往夸克官方 HTTPS 域名。',
    });

    new Setting(card)
      .setName('二维码扫码登录')
      .setDesc('弹窗内显示可扫描的二维码并自动检查扫码结果，确认后自动保存会话；若当前环境无法提取 Cookie，请改用下方手动粘贴 Cookie。')
      .addButton((button) => button
        .setButtonText('生成二维码')
        .setCta()
        .onClick(async () => {
          try {
            await this.plugin.startQuarkQrLogin(() => this.display());
          } catch (error) {
            new Notice(`生成失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }))
      .addButton((button) => button
        .setButtonText('立即检查扫码状态')
        .onClick(async () => {
          try {
            const cookie = await this.plugin.confirmQuarkQrLogin();
            if (cookie) this.display();
          } catch (error) {
            new Notice(`扫码确认失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }));

    new Setting(card)
      .setName('手动粘贴 Cookie')
      .setDesc('从夸克网页版请求中复制 Cookie 头，仅保留 __ 开头的会话字段。')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('__pus=...; __puus=...')
          .setValue(this.plugin.credentials.getQuarkCookie());
        text.inputEl.dataset.dcsCookieInput = 'true';
      })
      .addButton((button) => button
        .setButtonText('保存 Cookie')
        .onClick(async () => {
          const input = card.querySelector<HTMLInputElement>('[data-dcs-cookie-input="true"]');
          const raw = input?.value ?? '';
          try {
            await this.plugin.connectQuarkCookie(raw);
            new Notice('夸克 Cookie 已保存');
            this.display();
          } catch (error) {
            new Notice(`Cookie 无效：${error instanceof Error ? error.message : String(error)}`);
          }
        }));

    new Setting(card)
      .setName('测试连接')
      .addButton((button) => button
        .setButtonText('测试')
        .onClick(async () => {
          button.setDisabled(true).setButtonText('测试中…');
          try {
            const info = await this.plugin.testConnection();
            new Notice(`连接成功：${info.displayName ?? info.accountId ?? '夸克网盘'}`);
          } catch (error) {
            new Notice(`连接失败：${error instanceof Error ? error.message : String(error)}`);
          } finally {
            button.setDisabled(false).setButtonText('测试');
          }
        }));

    new Setting(card)
      .setName('网盘端根目录名')
      .setDesc('在夸克网盘「我的文件」根目录下创建的专用文件夹名。')
      .addText((text) => text
        .setPlaceholder('Obsidian Dual Sync')
        .setValue(this.plugin.settings.quark.remoteDirName)
        .onChange(async (value) => {
          this.plugin.settings.quark.remoteDirName = value.trim();
          await this.plugin.saveSettings();
        }));
  }

  private addCommonSection(): void {
    const card = this.containerEl.createDiv('dual-cloud-sync-setting-card');
    card.createEl('h3', { text: '同步设置' });

    new Setting(card)
      .setName('设备名称')
      .addText((text) => text
        .setValue(this.plugin.settings.deviceName)
        .onChange(async (value) => {
          this.plugin.settings.deviceName = value.trim();
          await this.plugin.saveSettings();
        }));

    new Setting(card)
      .setName('默认同步方式')
      .setDesc('手动同步时可在「同步确认」弹窗中改选，勾选「仅对本次生效」即不修改此默认值。')
      .addDropdown((select) => {
        for (const mode of SYNC_MODES) select.addOption(mode.id, mode.label);
        return select
          .setValue(this.plugin.settings.syncMode)
          .onChange(async (value) => {
            if (!isSyncMode(value)) return;
            this.plugin.settings.syncMode = value;
            await this.plugin.saveSettings();
          });
      });

    new Setting(card)
      .setName('启动时自动同步')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.syncOnStartup)
        .onChange(async (value) => {
          this.plugin.settings.syncOnStartup = value;
          await this.plugin.saveSettings();
          this.plugin.rescheduleAutoSync();
        }));

    new Setting(card)
      .setName('定时同步间隔（分钟，0 表示关闭）')
      .addText((text) => text
        .setValue(String(this.plugin.settings.autoSyncIntervalMinutes))
        .onChange(async (value) => {
          const parsed = Number(value);
          this.plugin.settings.autoSyncIntervalMinutes = Number.isFinite(parsed) ? Math.max(0, Math.min(1440, Math.floor(parsed))) : 0;
          await this.plugin.saveSettings();
          this.plugin.rescheduleAutoSync();
        }));

    new Setting(card)
      .setName('编辑后防抖同步延迟（秒，0 表示关闭）')
      .addText((text) => text
        .setValue(String(this.plugin.settings.syncOnModifyDebounceSeconds))
        .onChange(async (value) => {
          const parsed = Number(value);
          this.plugin.settings.syncOnModifyDebounceSeconds = Number.isFinite(parsed) ? Math.max(0, Math.min(600, Math.floor(parsed))) : 0;
          await this.plugin.saveSettings();
          this.plugin.rescheduleAutoSync();
        }));

    new Setting(card)
      .setName('单文件大小上限（MB）')
      .setDesc('超过上限的文件不会上传或下载。')
      .addText((text) => text
        .setValue(String(Math.round(this.plugin.settings.maxFileBytes / (1024 * 1024))))
        .onChange(async (value) => {
          const mb = Number(value);
          this.plugin.settings.maxFileBytes = Number.isFinite(mb) && mb > 0
            ? Math.min(1024, Math.max(1, Math.floor(mb))) * 1024 * 1024
            : 50 * 1024 * 1024;
          await this.plugin.saveSettings();
        }));

    new Setting(card)
      .setName('首次同步需手动确认')
      .setDesc('首次在新云端目录同步前必须先手动执行一次，防止误将空库覆盖云端或把云端内容铺满本地。')
      .addToggle((toggle) => toggle
        .setValue(this.plugin.settings.confirmBeforeFirstSync)
        .onChange(async (value) => {
          this.plugin.settings.confirmBeforeFirstSync = value;
          await this.plugin.saveSettings();
        }));

    new Setting(card)
      .setName('额外排除规则（每行一条）')
      .setDesc('支持简单 glob，如 **/private、*.tmp、archive/。插件配置目录与冲突目录始终排除。')
      .addTextArea((area) => area
        .setValue(this.plugin.settings.excludePatterns.join('\n'))
        .onChange(async (value) => {
          this.plugin.settings.excludePatterns = value.split('\n').map((line) => line.trim()).filter(Boolean);
          await this.plugin.saveSettings();
        }));
  }

  private addStatusSection(): void {
    const card = this.containerEl.createDiv('dual-cloud-sync-setting-card');
    card.createEl('h3', { text: '同步状态' });
    const state = this.plugin.settings.states[this.plugin.settings.provider];
    const status = card.createDiv('dual-cloud-sync-status');
    status.createDiv('dcs-row').createSpan({ text: `插件版本：${this.plugin.manifest.version}` });
    status.createDiv('dcs-row').createSpan({ text: `当前后端：${this.plugin.settings.provider === 'baidu' ? '百度网盘' : '夸克网盘'}` });
    status.createDiv('dcs-row').createSpan({
      text: `同步方式：${SYNC_MODES.find((mode) => mode.id === this.plugin.settings.syncMode)?.label ?? '双向同步'}`,
    });
    status.createDiv('dcs-row').createSpan({
      text: `上次同步：${state.lastSyncedAt ? new Date(state.lastSyncedAt).toLocaleString() : '尚未同步'}`,
    });
    status.createDiv('dcs-row').createSpan({
      text: `已跟踪真实文件：${Object.keys(state.snapshots).length}`,
    });
    if (state.pendingConflictNotice.length > 0) {
      status.createDiv('dcs-row').createSpan({
        text: `最近冲突副本：${state.pendingConflictNotice.length} 个（位于 .dual-cloud-sync-conflicts/）`,
      });
    }

    new Setting(card)
      .setName('立即同步')
      .addButton((button) => button
        .setButtonText('立即执行同步')
        .setCta()
        .onClick(async () => {
          await this.plugin.syncNow(true);
          this.display();
        }))
      .addButton((button) => button
        .setButtonText('查看日志')
        .onClick(() => this.plugin.showLogModal()));

    new Setting(card)
      .setName('云端文件清单（按需下载）')
      .setDesc('只列出云端真实文件名与大小，勾选后单个下载正文；与「上传真实文件 · 远端仅清单」模式配合使用。')
      .addButton((button) => button
        .setButtonText('查看清单')
        .onClick(() => { void this.plugin.showRemoteListModal(); }));

    new Setting(card)
      .setName('清理旧版云端对象目录')
      .setDesc('如曾使用旧版内容寻址布局，可删除云端根目录残留的 objects/ 与 events/ 文件夹，不影响真实笔记文件。')
      .addButton((button) => button
        .setButtonText('清理旧版目录')
        .onClick(async () => {
          if (!(await confirmAction(
            this.app,
            '确定删除当前云盘同步根目录下旧版的 objects/ 与 events/ 文件夹？真实笔记文件不受影响。',
            '确认清理',
          ))) return;
          try {
            await this.plugin.cleanupLegacyCloudLayout();
            new Notice('已清理旧版 objects/ 与 events/ 目录');
            this.display();
          } catch (error) {
            new Notice(`清理失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }));
  }

  private addPairingSection(): void {
    const card = this.containerEl.createDiv('dual-cloud-sync-setting-card');
    card.createEl('h3', { text: '多设备配置迁移（加密配对码）' });
    card.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '主设备导出加密配对码，副设备粘贴并输入相同保护密码即可复用 AppKey、AppSecret、OAuth Token / Cookie 与目录设置，无需在每台设备重复申请开发者应用或再次授权。配对码经 AES-256-GCM + PBKDF2 加密；本机设备标识与同步基线不会被覆盖。',
    });

    let exportPassword = '';
    new Setting(card)
      .setName('导出配对码')
      .setDesc('设置至少 6 位的保护密码，再通过安全渠道把配对码传给另一台设备。')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('配对保护密码（至少 6 位）')
          .onChange((value) => { exportPassword = value.trim(); });
      })
      .addButton((button) => button
        .setButtonText('导出')
        .onClick(async () => {
          try {
            const code = await this.plugin.exportConfigPairingCode(exportPassword);
            new PairingCodeModal(this.app, code).open();
          } catch (error) {
            new Notice(`导出失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }));

    let importCode = '';
    new Setting(card)
      .setName('粘贴配对码')
      .addTextArea((area) => area
        .setPlaceholder('DCSYNC:v1:...')
        .onChange((value) => { importCode = value.trim(); }));

    let importPassword = '';
    new Setting(card)
      .setName('导入并应用')
      .setDesc('导入后本机设备标识与同步基线保持不变；建议先手动执行一次同步确认。')
      .addText((text) => {
        text.inputEl.type = 'password';
        text.setPlaceholder('导出时设置的保护密码')
          .onChange((value) => { importPassword = value.trim(); });
      })
      .addButton((button) => button
        .setButtonText('导入配置')
        .setCta()
        .onClick(async () => {
          try {
            const config = await this.plugin.importConfigPairingCode(importCode, importPassword);
            new Notice(`配置导入成功：${config.provider === 'baidu' ? '百度网盘' : '夸克网盘'}，请手动执行一次同步确认`);
            this.display();
          } catch (error) {
            new Notice(`导入失败：${error instanceof Error ? error.message : String(error)}`);
          }
        }));
  }
}

class PairingCodeModal extends Modal {
  constructor(app: App, private readonly code: string) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h3', { text: '加密配置配对码已生成' });
    contentEl.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '请将配对码和导出时设置的保护密码通过安全渠道分别发送给另一台设备。配对码包含网盘凭据，请勿公开发布；本机设备标识与同步基线不包含在内。',
    });
    const box = contentEl.createEl('textarea', { cls: 'dual-cloud-sync-pairing-code' });
    box.value = this.code;
    box.readOnly = true;
    box.rows = 6;
    const row = contentEl.createDiv('dcs-modal-row');
    row.createEl('button', { text: '复制配对码' }).onclick = async () => {
      const copied = await copyText(this.code, box);
      if (copied) {
        new Notice('配对码已复制到剪贴板');
      } else {
        box.select();
        new Notice('无法访问剪贴板，请手动全选复制');
      }
    };
    row.createEl('button', { text: '关闭' }).onclick = () => this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

/** One-step OAuth code handoff for Baidu's oob (out-of-band) flow. */
class BaiduAuthModal extends Modal {
  private errorEl: HTMLElement | null = null;
  private statusEl: HTMLElement | null = null;
  private urlBox: HTMLTextAreaElement | null = null;
  private appKeyInput: HTMLInputElement | null = null;
  private secretInput: HTMLInputElement | null = null;
  private submitButton: HTMLButtonElement | null = null;
  private codeInput: HTMLTextAreaElement | null = null;

  constructor(
    app: App,
    private readonly plugin: DualCloudSyncPlugin,
    private readonly onSuccess: () => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.createEl('h3', { text: '百度网盘网页授权' });
    contentEl.createEl('p', {
      cls: 'dual-cloud-sync-hint',
      text: '百度官方授权页必须带应用 AppKey。若还没有 AppKey，点「前往开放平台」创建应用；填好 AppKey / AppSecret 后点「打开百度授权网页」，登录并同意授权，复制页面显示的授权码 Code 粘贴到下方即可自动兑换 Token。插件不会读取剪贴板，授权码只发往 openapi.baidu.com。',
    });

    const credRow = contentEl.createDiv('dcs-modal-row dcs-modal-row-cred');
    const appKeyWrap = credRow.createDiv('dcs-modal-field');
    appKeyWrap.createDiv({ cls: 'dcs-modal-label', text: 'AppKey' });
    this.appKeyInput = appKeyWrap.createEl('input');
    this.appKeyInput.type = 'text';
    this.appKeyInput.placeholder = '百度开放平台 AppKey';
    this.appKeyInput.value = this.plugin.settings.baidu.appKey;
    this.appKeyInput.oninput = () => {
      this.plugin.settings.baidu.appKey = this.appKeyInput!.value.trim();
      void this.plugin.saveSettings();
      if (this.errorEl) this.errorEl.style.display = 'none';
      this.refreshAuthUrl();
    };
    const secretWrap = credRow.createDiv('dcs-modal-field');
    secretWrap.createDiv({ cls: 'dcs-modal-label', text: 'AppSecret' });
    this.secretInput = secretWrap.createEl('input');
    this.secretInput.type = 'password';
    this.secretInput.placeholder = '百度开放平台 SecretKey';
    this.secretInput.value = this.plugin.credentials.getBaiduSecret();
    this.secretInput.oninput = () => {
      void this.plugin.credentials.setBaiduSecret(this.secretInput!.value.trim());
      if (this.errorEl) this.errorEl.style.display = 'none';
    };

    const openRow = contentEl.createDiv('dcs-modal-row');
    openRow.createEl('button', { text: '打开百度授权网页', cls: 'mod-cta' }).onclick = () => {
      void this.openAuthPage();
    };
    openRow.createEl('button', { text: '前往开放平台' }).onclick = () => {
      void this.openConsole();
    };
    openRow.createEl('button', { text: '复制链接' }).onclick = async () => {
      this.refreshAuthUrl();
      const url = this.urlBox?.value.trim() ?? '';
      if (!url) {
        this.showError('请先填写百度开放平台的 AppKey');
        return;
      }
      const copied = await copyText(url, this.urlBox);
      if (copied) {
        new Notice('百度授权链接已复制，请粘贴到浏览器打开');
      } else {
        this.urlBox?.select();
        new Notice('无法访问剪贴板，请手动全选上方链接复制');
      }
    };

    this.statusEl = contentEl.createDiv('dual-cloud-sync-hint');
    this.urlBox = contentEl.createEl('textarea', { cls: 'dual-cloud-sync-pairing-code' });
    this.urlBox.readOnly = true;
    this.urlBox.rows = 2;
    this.urlBox.placeholder = '授权网页地址将显示在这里；若浏览器未自动弹出，请复制链接手动打开。手机端授权完成后请复制授权码，切回 Obsidian 粘贴。';

    const inputRow = contentEl.createDiv('dcs-modal-row');
    this.codeInput = inputRow.createEl('textarea');
    this.codeInput.placeholder = '粘贴页面显示的授权码 Code';
    this.codeInput.rows = 3;

    this.errorEl = contentEl.createDiv('dual-cloud-sync-hint dcs-modal-error');
    this.errorEl.style.display = 'none';

    const actions = contentEl.createDiv('dcs-modal-row');
    actions.createEl('button', { text: '返回设置' }).onclick = () => this.close();
    this.submitButton = actions.createEl('button', {
      text: '兑换并保存 Token',
      cls: 'mod-cta',
    });
    this.submitButton.onclick = () => { void this.submit(); };

    if (this.plugin.settings.baidu.appKey.trim()) {
      void this.openAuthPage();
    } else {
      this.statusEl.setText('还没有 AppKey？点「前往开放平台」创建应用并实名认证；填好 AppKey 与 AppSecret 后，点「打开百度授权网页」即可跳转官方授权页。');
      this.appKeyInput.focus();
    }
  }

  private refreshAuthUrl(): void {
    const appKey = this.appKeyInput?.value.trim() ?? '';
    if (!appKey) {
      if (this.urlBox) this.urlBox.value = '';
      return;
    }
    const url = getBaiduAuthorizationUrl(appKey);
    if (this.urlBox) this.urlBox.value = url;
    this.statusEl?.setText('授权链接已生成；点「打开百度授权网页」打开系统浏览器，或复制链接手动打开。');
  }

  private async openConsole(): Promise<void> {
    const method = await openExternalUrl(BAIDU_CONSOLE_URL, { isMobileApp: Platform.isMobileApp });
    const text = method !== 'none'
      ? '已打开百度网盘开放平台；完成实名认证并创建应用后，将 AppKey / AppSecret 填入上方。'
      : `无法自动打开浏览器，请手动访问 ${BAIDU_CONSOLE_URL} 创建应用。`;
    this.statusEl?.setText(text);
    new Notice(method !== 'none' ? '已打开百度网盘开放平台' : text, 8000);
  }

  private async openAuthPage(): Promise<void> {
    const appKey = this.appKeyInput?.value.trim() ?? '';
    const secret = this.secretInput?.value.trim() ?? '';
    if (!appKey) {
      // OAuth requires client_id: guide the user to the official console and still open a browser.
      new Notice('尚未填写 AppKey：已打开百度网盘开放平台，创建应用后填入 AppKey 再点「打开百度授权网页」', 8000);
      this.showError('缺少 AppKey：百度官方授权地址必须带 client_id。请先创建应用并把 AppKey 填到上方；也可以直接点「前往开放平台」。');
      this.appKeyInput?.focus();
      void this.openConsole();
      return;
    }

    this.plugin.settings.baidu.appKey = appKey;
    void this.plugin.saveSettings();
    if (secret) void this.plugin.credentials.setBaiduSecret(secret);
    if (!secret) this.showError('提示：还需填写 AppSecret，否则兑换 Token 会失败');
    else if (this.errorEl) this.errorEl.style.display = 'none';

    this.refreshAuthUrl();
    const url = this.urlBox?.value.trim() || getBaiduAuthorizationUrl(appKey);
    // Start the external open synchronously within the click gesture.
    const openPromise = openExternalUrl(url, { isMobileApp: Platform.isMobileApp });
    const method = await openPromise;
    const mobileTip = Platform.isMobileApp
      ? '手机端可在系统浏览器或应用内浏览器完成授权，再复制授权码切回 Obsidian 粘贴。'
      : '';
    const text = method !== 'none'
      ? `已请求打开系统浏览器中的百度授权页；登录同意后复制页面给出的 Code 粘贴到下方。若没有弹出，请点「复制链接」。${mobileTip}`
      : `无法自动打开浏览器，请点「复制链接」粘贴到浏览器打开。${mobileTip}`;
    this.statusEl?.setText(text);
    new Notice(method !== 'none' ? '已打开百度授权网页，请登录并同意授权' : '无法自动打开浏览器，请点「复制链接」', 8000);
  }

  private showError(message: string): void {
    if (!this.errorEl) return;
    this.errorEl.textContent = message;
    this.errorEl.style.display = '';
  }

  private async submit(): Promise<void> {
    const code = this.codeInput?.value.trim() ?? '';
    if (!code) {
      this.showError('请先粘贴百度授权页显示的 Code');
      return;
    }
    if (this.errorEl) this.errorEl.style.display = 'none';
    if (this.submitButton) {
      this.submitButton.disabled = true;
      this.submitButton.textContent = '正在兑换…';
    }
    try {
      this.plugin.settings.baidu.appKey = this.appKeyInput?.value.trim() ?? '';
      const secret = this.secretInput?.value.trim() ?? '';
      if (secret) await this.plugin.credentials.setBaiduSecret(secret);
      await this.plugin.connectBaidu(code);
      new Notice('百度网盘授权成功');
      this.close();
      this.onSuccess();
    } catch (error) {
      this.showError(`授权失败：${error instanceof Error ? error.message : String(error)}`);
      if (this.submitButton) {
        this.submitButton.disabled = false;
        this.submitButton.textContent = '兑换并保存 Token';
      }
    }
  }

  onClose(): void {
    this.contentEl.empty();
    this.errorEl = null;
    this.statusEl = null;
    this.urlBox = null;
    this.appKeyInput = null;
    this.secretInput = null;
    this.submitButton = null;
    this.codeInput = null;
  }
}
