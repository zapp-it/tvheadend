// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Tvheadend contributors

interface DvbiEntry {
  iptv_url: string
  iptv_muxname: string
  iptv_sname: string
  channel_number: string
  iptv_icon: string
  iptv_epgid: string
  iptv_interface: string
  iptv_ret_url: string
  iptv_tags: string
  spriority: number
  iptv_send_reports: number
  enabled: number
  dvbi_service_type: number
}

declare function tvhParseDvbi(
  text: string,
  translate: (message: string) => string,
): {
  name: string
  entries: DvbiEntry[]
  remote: boolean
  remoteEntries: boolean[]
  maxStreams: number
  maxTimeout: number
  tagIndexes: { name: string; index: number }[]
  providerNetworkName: string
  networkId: number
  autoMapEpg: number
  epgScan: number
  ignoreChannelNumbers: number
}
