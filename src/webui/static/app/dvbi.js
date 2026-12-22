// SPDX-License-Identifier: GPL-3.0-or-later
// Copyright (C) 2026 Tvheadend contributors

globalThis.tvhParseDvbi = function(text, _)
{
    var dvb = 'urn:dvb:metadata:servicediscovery:2024';
    var tvh = 'urn:wba:tvheadend:2026';
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var root = doc.documentElement;
    var services, extensions, lcns, extensionMap = Object.create(null);
    var lcnMap = Object.create(null), entries = [], remoteEntries = [], remote = false;
    var network = '', maxStreams = 0, maxTimeout = 0, containers, streamLimit, i, j;
    var tagIndexes = Object.create(null);
    var providerNetworkName = '', networkId = 0, autoMapEpg = 1, epgScan = 1;
    var ignoreChannelNumbers = 0;

    function children(parent, ns, name) {
        var result = [], node;
        for (node = parent.firstElementChild; node; node = node.nextElementSibling)
            if (node.namespaceURI === ns && node.localName === name)
                result.push(node);
        return result;
    }

    function value(parent, ns, name) {
        var nodes = children(parent, ns, name);
        if (nodes.length > 1)
            throw new Error(_('Duplicate DVB-I field.'));
        return nodes.length ? nodes[0].textContent.trim() : '';
    }

    function number(text, fallback, min, max) {
        var n;
        if (text === '')
            return fallback;
        if (!/^-?\d+$/.test(text))
            throw new Error(_('Invalid DVB-I integer.'));
        n = Number(text);
        if (!Number.isSafeInteger(n) || n < min || n > max)
            throw new Error(_('Invalid DVB-I integer.'));
        return n;
    }

    function boolean(text, fallback) {
        if (text === '')
            return fallback;
        if (text === 'true' || text === '1')
            return 1;
        if (text === 'false' || text === '0')
            return 0;
        throw new Error(_('Invalid DVB-I boolean.'));
    }

    if (!root || root.localName !== 'ServiceList' || root.namespaceURI !== dvb ||
        doc.getElementsByTagName('parsererror').length)
        throw new Error(_('Invalid DVB-I ServiceList XML.'));

    containers = children(root, tvh, 'Channels');
    if (containers.length > 1)
        throw new Error(_('Duplicate DVB-I channel metadata.'));
    if (containers.length) {
        var metadata = containers[0];
        if (metadata.hasAttribute('maxStreams')) {
            streamLimit = metadata.getAttribute('maxStreams');
            if (streamLimit === '')
                throw new Error(_('Invalid DVB-I integer.'));
            maxStreams = number(streamLimit, 0, 0, 2147483647);
        }
        if (metadata.hasAttribute('maxTimeout')) {
            var timeout = metadata.getAttribute('maxTimeout');
            if (timeout === '')
                throw new Error(_('Invalid DVB-I integer.'));
            maxTimeout = number(timeout, 0, 0, 2147483647);
        }
        if (metadata.hasAttribute('providerNetworkName'))
            providerNetworkName = metadata.getAttribute('providerNetworkName');
        if (metadata.hasAttribute('networkId')) {
            var idText = metadata.getAttribute('networkId');
            if (idText === '')
                throw new Error(_('Invalid DVB-I integer.'));
            networkId = number(idText, 0, 0, 65535);
        }
        if (metadata.hasAttribute('autoMapEpg')) {
            var autoMapText = metadata.getAttribute('autoMapEpg');
            if (autoMapText === '')
                throw new Error(_('Invalid DVB-I boolean.'));
            autoMapEpg = boolean(autoMapText, 1);
        }
        if (metadata.hasAttribute('epgScan')) {
            var epgScanText = metadata.getAttribute('epgScan');
            if (epgScanText === '')
                throw new Error(_('Invalid DVB-I boolean.'));
            epgScan = boolean(epgScanText, 1);
        }
        if (metadata.hasAttribute('ignoreChannelNumbers')) {
            var ignoreText = metadata.getAttribute('ignoreChannelNumbers');
            if (ignoreText === '')
                throw new Error(_('Invalid DVB-I boolean.'));
            ignoreChannelNumbers = boolean(ignoreText, 0);
        }
    }

    extensions = root.getElementsByTagNameNS(tvh, 'Channel');
    for (i = 0; i < extensions.length; i++) {
        var ref = extensions[i].getAttribute('serviceRef');
        var instanceId = extensions[i].getAttribute('instanceId');
        var key = ref + '\n' + instanceId;
        if (!ref || !instanceId || extensionMap[key])
            throw new Error(_('Invalid or duplicate DVB-I channel reference.'));
        extensionMap[key] = extensions[i];
    }
    lcns = root.getElementsByTagNameNS(dvb, 'LCN');
    for (i = 0; i < lcns.length; i++) {
        var lcnRef = lcns[i].getAttribute('serviceRef');
        var lcn = number(lcns[i].getAttribute('channelNumber') || '', 0, 1, 999999);
        if (lcnRef && lcn && !lcnMap[lcnRef])
            lcnMap[lcnRef] = lcn;
    }
    services = children(root, dvb, 'Service');
    for (i = 0; i < services.length; i++) {
        var service = services[i];
        var id = value(service, dvb, 'UniqueIdentifier');
        var name = value(service, dvb, 'ServiceName');
        var instances = children(service, dvb, 'ServiceInstance');
        if (!id || !name || !instances.length)
            throw new Error(_('DVB-I service is missing a name, identifier or stream.'));
        for (j = 0; j < instances.length; j++) {
            var instance = instances[j];
            var iid = instance.getAttribute('id') || '';
            var extKey = id + '\n' + iid;
            var ext = extensionMap[extKey];
            var rtsp = children(instance, dvb, 'RTSPDeliveryParameters');
            var multicast = children(instance, dvb, 'MulticastTSDeliveryParameters');
            var url = '', address, tags = [], tagNodes, tagContainer, n, channelNetwork;
            var channelRemote = 0;
            if (rtsp.length === 1 && !multicast.length) {
                url = value(rtsp[0], dvb, 'RTSPURL');
                if (!/^rtsps?:\/\//i.test(url))
                    throw new Error(_('Invalid DVB-I RTSP URL.'));
            } else if (multicast.length === 1 && !rtsp.length) {
                address = children(multicast[0], dvb, 'IPMulticastAddress');
                if (address.length !== 1)
                    throw new Error(_('Invalid DVB-I multicast address.'));
                var host = address[0].getAttribute('Address');
                var port = number(address[0].getAttribute('Port') || '', 0, 1, 65535);
                if (!host || !port || !/^[0-9a-fA-F:.]+$/.test(host))
                    throw new Error(_('Invalid DVB-I multicast address.'));
                url = 'rtp://@' + (host.indexOf(':') >= 0 ? '[' + host + ']' : host) + ':' + port;
            } else {
                throw new Error(_('Unsupported DVB-I delivery parameters.'));
            }
            if (extensions.length && !ext)
                throw new Error(_('DVB-I stream is missing its Tvheadend metadata.'));
            if (ext) {
                delete extensionMap[extKey];
                tagContainer = children(ext, tvh, 'tags');
                if (tagContainer.length > 1)
                    throw new Error(_('Duplicate DVB-I tags.'));
                tagNodes = tagContainer.length ? children(tagContainer[0], tvh, 'tag') : [];
                for (n = 0; n < tagNodes.length; n++) {
                    var tag = tagNodes[n].textContent.trim();
                    if (tag.indexOf('\n') >= 0 || tag.indexOf('\r') >= 0)
                        throw new Error(_('Invalid DVB-I tag.'));
                    if (tagNodes[n].hasAttribute('sortIndex')) {
                        var indexText = tagNodes[n].getAttribute('sortIndex');
                        if (!tag || indexText === '')
                            throw new Error(_('Invalid DVB-I tag sort index.'));
                        var index = number(indexText, 0, 0, 4294967295);
                        var tagKey = tag.toLowerCase();
                        if (tagIndexes[tagKey] && tagIndexes[tagKey].index !== index)
                            throw new Error(_('Conflicting DVB-I tag sort indexes.'));
                        tagIndexes[tagKey] = { name: tag, index: index };
                    }
                    if (tag) tags.push(tag);
                }
                channelNetwork = value(ext, tvh, 'network');
                if (network && channelNetwork && network !== channelNetwork)
                    throw new Error(_('DVB-I channels specify different networks.'));
                if (channelNetwork) network = channelNetwork;
                channelRemote = boolean(value(ext, tvh, 'channelremotetimeshift'), 0);
                remote = remote || !!channelRemote;
            }
            var get = function(field) { return ext ? value(ext, tvh, field) : ''; };
            entries.push({
                iptv_url: url,
                iptv_muxname: get('muxandservicename') || name,
                iptv_sname: name,
                channel_number: String(number(get('number'), lcnMap[id] || 0, 1, 999999)),
                iptv_icon: get('logo'),
                iptv_epgid: get('epgid'),
                iptv_interface: get('interface'),
                iptv_ret_url: get('muxretransmissionurl'),
                iptv_tags: tags.join('\n'),
                spriority: number(get('muxstreamingpriority'), 0, -2147483648, 2147483647),
                iptv_send_reports: boolean(get('muxrtcp'), 0),
                enabled: boolean(get('enabled'), 1),
                dvbi_service_type: number(get('servicetypeoverride'), -1, -1, 6) + 1
            });
            remoteEntries.push(!!channelRemote);
        }
    }
    if (!entries.length || Object.keys(extensionMap).length)
        throw new Error(_('DVB-I channel references do not match its services.'));
    return { name: network || value(root, dvb, 'Name') || 'DVB-I', entries: entries,
             remote: remote, remoteEntries: remoteEntries, maxStreams: maxStreams,
             maxTimeout: maxTimeout,
             tagIndexes: Object.keys(tagIndexes).map(function(key) { return tagIndexes[key]; }),
             providerNetworkName: providerNetworkName,
             networkId: networkId, autoMapEpg: autoMapEpg, epgScan: epgScan,
             ignoreChannelNumbers: ignoreChannelNumbers };
};
