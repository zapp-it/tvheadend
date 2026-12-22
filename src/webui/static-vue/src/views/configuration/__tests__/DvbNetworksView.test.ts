// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Tvheadend contributors

/*
 * DvbNetworksView — the Force Scan toolbar action. The grid, the
 * toolbar and the dialogs are stubs from the grid view test utils.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import DvbNetworksView from '../DvbNetworksView.vue'

const stubs = await vi.hoisted(() => import('@/test/__helpers__/gridViewTestUtils'))
const ask = vi.hoisted(() => vi.fn())
const showError = vi.hoisted(() => vi.fn())
vi.mock('@/components/IdnodeGrid.vue', () => stubs.idnodeGridWithToolbar)
vi.mock('@/components/ActionMenu.vue', () => stubs.actionMenu)
vi.mock('@/components/IdnodeEditor.vue', () => stubs.emptyComponent)
vi.mock('@/components/IdnodePickClassDialog.vue', () => stubs.emptyComponent)
vi.mock('primevue/dialog', async () => {
  const { defineComponent, h } = await import('vue')
  return {
    default: defineComponent({
      props: { visible: Boolean },
      setup: (props, { slots }) => () => props.visible
        ? h('section', { role: 'dialog' }, [slots.default?.(), slots.footer?.()])
        : null,
    }),
  }
})
vi.mock('vue-router', () => stubs.vueRouter)
vi.mock('@/composables/useConfirmDialog', () => ({ useConfirmDialog: () => ({ ask }) }))
vi.mock('@/composables/useErrorDialog', () => ({ useErrorDialog: () => ({ show: showError }) }))
vi.mock('@/composables/useToastNotify', () => stubs.toastNotify)
vi.mock('@/api/client', () => stubs.apiClient)

stubs.resetEachTest()

beforeEach(() => {
  ask.mockReset().mockResolvedValue(true)
  showError.mockReset()
})

describe('DvbNetworksView Force Scan', () => {
  stubs.runForceScanTests({
    view: DvbNetworksView,
    actionId: 'scan',
    endpoint: 'mpegts/network/scan',
    toasts: ['Scan started on 1 network.', 'Scan started on 2 networks.'],
    failPrefix: 'Failed to start scan',
  })

  describe('DvbNetworksView DVB-I import', () => {
    beforeEach(() => {
      const parse = DOMParser.prototype.parseFromString
      vi.spyOn(DOMParser.prototype, 'parseFromString').mockImplementation(function (
        this: DOMParser, text, type,
      ) {
        const doc = parse.call(this, text, type)
        // happy-dom does not implement namespace-aware descendant lookup.
        Object.defineProperty(doc.documentElement, 'getElementsByTagNameNS', {
          value: (namespace: string, name: string) =>
            [...doc.documentElement.querySelectorAll('*')].filter(
              (element) => element.namespaceURI === namespace && element.localName === name,
            ),
        })
        return doc
      })
    })
    afterEach(() => vi.restoreAllMocks())

    function xml(remote = false, second = false) {
      return `<ServiceList xmlns="urn:dvb:metadata:servicediscovery:2024"
        xmlns:tvh="urn:wba:tvheadend:2026">
        <Service>
          <UniqueIdentifier>service1</UniqueIdentifier><ServiceName>Test</ServiceName>
          <ServiceInstance id="stream1">
            <RTSPDeliveryParameters><RTSPURL>rtsp://example.test/stream</RTSPURL></RTSPDeliveryParameters>
          </ServiceInstance>
          ${second ? `<ServiceInstance id="stream2">
            <RTSPDeliveryParameters><RTSPURL>rtsp://example.test/hd</RTSPURL></RTSPDeliveryParameters>
          </ServiceInstance>` : ''}
        </Service>
        <tvh:Channels maxStreams="2" maxTimeout="15" providerNetworkName="Provider" networkId="42"
          autoMapEpg="false" epgScan="false" ignoreChannelNumbers="true">
          <tvh:Channel serviceRef="service1" instanceId="stream1">
            <tvh:network>Test Network</tvh:network><tvh:number>12</tvh:number>
            <tvh:muxandservicename>Test SD</tvh:muxandservicename>
            <tvh:channelremotetimeshift>${remote}</tvh:channelremotetimeshift>
            <tvh:tags><tvh:tag sortIndex="10">News</tvh:tag></tvh:tags>
          </tvh:Channel>
          ${second ? `<tvh:Channel serviceRef="service1" instanceId="stream2">
            <tvh:network>Test Network</tvh:network><tvh:number>12</tvh:number>
            <tvh:muxandservicename>Test HD</tvh:muxandservicename>
            <tvh:enabled>false</tvh:enabled>
            <tvh:channelremotetimeshift>true</tvh:channelremotetimeshift>
            <tvh:tags><tvh:tag sortIndex="2">Sport</tvh:tag></tvh:tags>
          </tvh:Channel>` : ''}
        </tvh:Channels>
      </ServiceList>`
    }

    async function selectFile(content: string) {
      const wrapper = stubs.mountSelected(DvbNetworksView)
      const input = wrapper.get('input[type="file"]')
      Object.defineProperty(input.element, 'files', {
        configurable: true,
        value: [{ text: () => Promise.resolve(content) }],
      })
      await input.trigger('change')
      await flushPromises()
      return wrapper
    }

    async function importFile(content: string) {
      const wrapper = await selectFile(content)
      await wrapper.get('button.dvb-networks__import-confirm').trigger('click')
      await flushPromises()
      return wrapper
    }

    it('imports parsed services with the expected API fields', async () => {
      await importFile(xml())
      expect(stubs.apiMock).toHaveBeenCalledWith('mpegts/network/import_dvbi', {
        name: 'Test Network',
        max_streams: 2,
        max_timeout: 15,
        pnetworkname: 'Provider',
        nid: 42,
        epgauto_default: 0,
        epg_scan: 0,
        ignore_chnum: 1,
        tag_indexes: [{ name: 'News', index: 10 }],
        entries: [expect.objectContaining({
          iptv_url: 'rtsp://example.test/stream',
          iptv_sname: 'Test',
          channel_number: '12',
          iptv_tags: 'News',
          enabled: 1,
          dvbi_service_type: 0,
        })],
      })
      expect(stubs.toast.success).toHaveBeenCalled()
    })

    it('previews network settings and each stream’s imported metadata', async () => {
      const content = xml(true, true).replace(
        '<tvh:muxandservicename>Test SD</tvh:muxandservicename>',
        `<tvh:muxandservicename>Test SD</tvh:muxandservicename>
         <tvh:epgid>123</tvh:epgid><tvh:logo>https://example.test/icon.png</tvh:logo>
         <tvh:interface>eth0</tvh:interface>
         <tvh:muxretransmissionurl>rtsp://example.test/replay</tvh:muxretransmissionurl>
         <tvh:muxstreamingpriority>8</tvh:muxstreamingpriority><tvh:muxrtcp>true</tvh:muxrtcp>
         <tvh:servicetypeoverride>2</tvh:servicetypeoverride>`,
      )
      const wrapper = await selectFile(content)
      const network = wrapper.get('.dvb-networks__import-network').text()
      for (const value of ['Provider', '42', '15', 'News: 10', 'Sport: 2']) {
        expect(network).toContain(value)
      }
      const rows = wrapper.findAll('tbody tr')
      const headers = wrapper.findAll('thead th').map((header) => header.text())
      const cells = (row: typeof rows[number]) =>
        Object.fromEntries(row.findAll('td').map((cell, index) => [headers[index], cell.text()]))
      expect(cells(rows[0]!)).toMatchObject({
        Number: '12',
        Channel: 'Test',
        Tags: 'News',
        'Mux / service': 'Test SD',
        'Type override': 'SD TV',
        'Icon URL': 'https://example.test/icon.png',
        Network: 'Test Network',
        'Stream URL': 'rtsp://example.test/stream',
        'EPG ID': '123',
        Interface: 'eth0',
        'Retransmission URL': 'rtsp://example.test/replay',
        'Streaming priority': '8',
        'Send RTCP status reports': 'Yes',
        'Initially enabled': 'Yes',
        'Remote timeshift': 'Not imported',
      })
      expect(cells(rows[1]!)).toMatchObject({
        Tags: 'Sport', 'Type override': 'Override disabled', 'Initially enabled': 'No',
      })
      expect(stubs.apiMock).not.toHaveBeenCalled()
      await wrapper.get('button.dvb-networks__import-confirm').trigger('click')
      await flushPromises()
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({
          entries: [expect.objectContaining({
            dvbi_service_type: 3, iptv_send_reports: 1, spriority: 8,
          })],
        }),
      )
    })

    it('does not import when the user declines the remote timeshift warning', async () => {
      ask.mockResolvedValue(false)
      await importFile(xml(true))
      expect(ask).toHaveBeenCalled()
      expect(stubs.apiMock).not.toHaveBeenCalled()
    })

    it('reports invalid XML without creating a network', async () => {
      await selectFile('<invalid/>')
      expect(stubs.apiMock).not.toHaveBeenCalled()
      expect(showError).toHaveBeenCalledWith(expect.objectContaining({
        message: 'Invalid DVB-I ServiceList XML.',
      }))
    })

    it('defaults to unlimited when the maxStreams attribute is absent', async () => {
      await importFile(xml().replace(' maxStreams="2"', ''))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ max_streams: 0 }),
      )
    })

    it('preserves the legacy timeout when maxTimeout is absent', async () => {
      await importFile(xml().replace(' maxTimeout="15"', ''))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ max_timeout: 0 }),
      )
    })

    it('enables EPG scanning for legacy files without epgScan', async () => {
      await importFile(xml().replace(' epgScan="false"', ''))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ epg_scan: 1 }),
      )
    })

    it('leaves legacy tag indexes unspecified', async () => {
      await importFile(xml().replace(' sortIndex="10"', ''))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ tag_indexes: [] }),
      )
    })

    it.each(['', '-1', '4294967296', 'invalid'])(
      'rejects invalid tag sort index %j',
      async (value) => {
        await selectFile(xml().replace('sortIndex="10"', `sortIndex="${value}"`))
        expect(stubs.apiMock).not.toHaveBeenCalled()
        expect(showError).toHaveBeenCalled()
      },
    )

    it('uses existing network defaults when optional settings are absent', async () => {
      await importFile(xml().replace(
        ' providerNetworkName="Provider" networkId="42"\n          autoMapEpg="false" epgScan="false" ' +
        'ignoreChannelNumbers="true"', '',
      ))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({
          pnetworkname: '', nid: 0, epgauto_default: 1, epg_scan: 1, ignore_chnum: 0,
        }),
      )
    })

    it.each([
      ['networkId="42"', 'networkId="-1"'],
      ['networkId="42"', 'networkId="65536"'],
      ['networkId="42"', 'networkId=""'],
      ['autoMapEpg="false"', 'autoMapEpg="invalid"'],
      ['epgScan="false"', 'epgScan="invalid"'],
      ['epgScan="false"', 'epgScan=""'],
      ['ignoreChannelNumbers="true"', 'ignoreChannelNumbers=""'],
      ['maxTimeout="15"', 'maxTimeout=""'],
      ['maxTimeout="15"', 'maxTimeout="-1"'],
      ['maxTimeout="15"', 'maxTimeout="2147483648"'],
      ['maxTimeout="15"', 'maxTimeout="invalid"'],
    ])('rejects invalid network metadata %s', async (original, replacement) => {
      await selectFile(xml().replace(original, replacement))
      expect(stubs.apiMock).not.toHaveBeenCalled()
      expect(showError).toHaveBeenCalled()
    })

    it.each(['0', '2147483647'])('imports the valid stream limit %s', async (value) => {
      await importFile(xml().replace('maxStreams="2"', `maxStreams="${value}"`))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ max_streams: Number(value) }),
      )
    })

    it.each(['0', '2147483647'])('imports the valid timeout %s', async (value) => {
      await importFile(xml().replace('maxTimeout="15"', `maxTimeout="${value}"`))
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({ max_timeout: Number(value) }),
      )
    })

    it.each(['', '-1', '2147483648', 'invalid'])(
      'rejects invalid maxStreams value %j before creating a network',
      async (value) => {
        await selectFile(xml().replace('maxStreams="2"', `maxStreams="${value}"`))
        expect(stubs.apiMock).not.toHaveBeenCalled()
        expect(showError).toHaveBeenCalled()
      },
    )

    it('rejects duplicate channel metadata containers', async () => {
      await selectFile(xml().replace('</tvh:Channels>', '</tvh:Channels><tvh:Channels/>'))
      expect(stubs.apiMock).not.toHaveBeenCalled()
      expect(showError).toHaveBeenCalled()
    })

    it('previews variants and imports only the checked stream', async () => {
      const wrapper = await selectFile(xml(false, true))
      const checks = wrapper.findAll('input[type="checkbox"]')
      expect(stubs.apiMock).not.toHaveBeenCalled()
      expect(checks).toHaveLength(2)
      expect((checks[0]!.element as HTMLInputElement).checked).toBe(true)
      expect((checks[1]!.element as HTMLInputElement).checked).toBe(false)
      await checks[0]!.setValue(false)
      await checks[1]!.setValue(true)
      await wrapper.get('button.dvb-networks__import-confirm').trigger('click')
      await flushPromises()
      expect(ask).toHaveBeenCalled()
      expect(stubs.apiMock).toHaveBeenCalledWith(
        'mpegts/network/import_dvbi', expect.objectContaining({
          max_streams: 2,
          tag_indexes: [{ name: 'Sport', index: 2 }],
          entries: [expect.objectContaining({
            iptv_url: 'rtsp://example.test/hd', iptv_muxname: 'Test HD', enabled: 1,
          })],
        }),
      )
    })

    it('does not warn about remote timeshift on an unchecked variant', async () => {
      await importFile(xml(false, true))
      expect(ask).not.toHaveBeenCalled()
      expect(stubs.apiMock).toHaveBeenCalledOnce()
    })

    it('cancels the preview without creating a network', async () => {
      const wrapper = await selectFile(xml())
      await wrapper.get('button.dvb-networks__import-cancel').trigger('click')
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
      expect(stubs.apiMock).not.toHaveBeenCalled()
    })

    it('keeps the selection for retry when an import fails', async () => {
      stubs.apiMock.mockRejectedValueOnce(new Error('Import failed.'))
      const wrapper = await importFile(xml())
      expect(showError).toHaveBeenCalledWith(expect.objectContaining({ message: 'Import failed.' }))
      expect(wrapper.find('[role="dialog"]').exists()).toBe(true)
      expect((wrapper.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true)
      await wrapper.get('button.dvb-networks__import-confirm').trigger('click')
      await flushPromises()
      expect(stubs.apiMock).toHaveBeenCalledTimes(2)
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    })

    it('prevents duplicate submissions while the request is in flight', async () => {
      let finish!: (value: object) => void
      stubs.apiMock.mockReturnValueOnce(new Promise<object>((resolve) => { finish = resolve }))
      const wrapper = await selectFile(xml())
      const button = wrapper.get('button.dvb-networks__import-confirm')
      await Promise.all([button.trigger('click'), button.trigger('click')])
      expect(stubs.apiMock).toHaveBeenCalledOnce()
      expect((button.element as HTMLButtonElement).disabled).toBe(true)
      finish({})
      await flushPromises()
      expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
    })

    it('supports searching and selecting or clearing all streams', async () => {
      const wrapper = await selectFile(xml(false, true))
      await wrapper.get('input[type="search"]').setValue('test hd')
      expect(wrapper.findAll('tbody tr')).toHaveLength(1)
      await wrapper.get('button.dvb-networks__import-select-all').trigger('click')
      await wrapper.get('input[type="search"]').setValue('')
      expect(wrapper.findAll('input[type="checkbox"]').every(
        (checkbox) => (checkbox.element as HTMLInputElement).checked,
      )).toBe(true)
      await wrapper.get('button.dvb-networks__import-clear').trigger('click')
      expect((wrapper.get('button.dvb-networks__import-confirm').element as HTMLButtonElement)
        .disabled).toBe(true)
      expect(stubs.apiMock).not.toHaveBeenCalled()
    })
  })
})
