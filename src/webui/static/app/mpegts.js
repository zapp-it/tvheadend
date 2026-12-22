tvheadend.parseDvbi = function(text)
{
    var dvb = 'urn:dvb:metadata:servicediscovery:2024';
    var tvh = 'urn:wba:tvheadend:2026';
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var root = doc.documentElement;
    var services, extensions, lcns, extensionMap = Object.create(null);
    var channelGroups, maxStreams = 0;
    var lcnMap = Object.create(null), entries = [], remote = false;
    var tagIndexes = Object.create(null);
    var network = '', i, j;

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

    channelGroups = children(root, tvh, 'Channels');
    if (channelGroups.length > 1)
        throw new Error(_('Duplicate DVB-I channel groups.'));
    if (channelGroups.length && channelGroups[0].hasAttribute('maxStreams')) {
        var maxStreamsText = channelGroups[0].getAttribute('maxStreams');
        if (!/^\d+$/.test(maxStreamsText))
            throw new Error(_('Invalid DVB-I maximum stream count.'));
        maxStreams = number(maxStreamsText, 0, 0, 2147483647);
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
                        var tagKey = tag.toLowerCase();
                        if (!tag || !/^\d+$/.test(indexText))
                            throw new Error(_('Invalid DVB-I tag sort index.'));
                        var tagIndex = number(indexText, 0, 0, 4294967295);
                        if (tagIndexes[tagKey] && tagIndexes[tagKey].index !== tagIndex)
                            throw new Error(_('Conflicting DVB-I tag sort indexes.'));
                        tagIndexes[tagKey] = { name: tag, index: tagIndex };
                    }
                    if (tag) tags.push(tag);
                }
                channelNetwork = value(ext, tvh, 'network');
                if (network && channelNetwork && network !== channelNetwork)
                    throw new Error(_('DVB-I channels specify different networks.'));
                if (channelNetwork) network = channelNetwork;
                var channelRemote = boolean(value(ext, tvh, 'channelremotetimeshift'), 0);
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
        }
    }
    if (!entries.length || Object.keys(extensionMap).length)
        throw new Error(_('DVB-I channel references do not match its services.'));
    return { name: network || value(root, dvb, 'Name') || 'DVB-I', entries: entries,
             maxStreams: maxStreams, tagIndexes: Object.keys(tagIndexes).map(function(key) {
                 return tagIndexes[key];
             }), remote: remote };
};

/*
 * DVB network
 */

tvheadend.networks = function(panel, index)
{
    if (!tvheadend.network_list) {
        tvheadend.network_list = new Ext.data.JsonStore({
            url: 'api/idnode/load',
            baseParams: { 'class': 'mpegts_network', 'enum': 1 },
            root: 'entries',
            fields: ['key', 'val'],
            id: 'key',
            autoLoad: true
        });
        tvheadend.network_builders = new Ext.data.JsonStore({
            url: 'api/mpegts/network/builders',
            root: 'entries',
            fields: ['class', 'caption', 'order', 'groups', 'props'],
            id: 'class',
            autoLoad: true
        });
        tvheadend.comet.on('mpegts_network', function() {
            // TODO: Might be a bit excessive
            tvheadend.network_builders.reload();
            tvheadend.network_list.reload();
        });
    }

    var scanButton = {
        name: 'scan',
        builder: function() {
            return new Ext.Toolbar.Button({
                tooltip: _('Force new scan (all muxes) for selected networks'),
                iconCls: 'find',
                text: _('Force Scan'),
                disabled: true
            });
        },
        callback: function(conf, e, store, select) {
            var r = select.getSelections();
            if (r && r.length > 0) {
                var uuids = [];
                for (var i = 0; i < r.length; i++)
                    uuids.push(r[i].id);
                tvheadend.Ajax({
                    url: 'api/mpegts/network/scan',
                    params: {
                        uuid: Ext.encode(uuids)
                    },    
                    success: function(d) {
                        store.reload();
                    }
                });
            }
        }
    };

    var importButton = {
        name: 'import_dvbi',
        builder: function() {
            return new Ext.Toolbar.Button({
                text: _('Import DVB-I'),
                tooltip: _('Import a DVB-I ServiceList into a new IPTV network')
            });
        },
        callback: function(conf, e, store) {
            var input = document.createElement('input');
            input.type = 'file';
            input.accept = '.xml,application/xml,text/xml';
            input.onchange = function() {
                if (!input.files || !input.files.length) return;
                var reader = new FileReader();
                reader.onerror = function() {
                    Ext.Msg.alert(_('Import DVB-I'), _('Unable to read the selected file.'));
                };
                reader.onload = function() {
                    var data;
                    try {
                        data = tvheadend.parseDvbi(reader.result);
                    } catch (error) {
                        Ext.Msg.alert(_('Import DVB-I'), Ext.util.Format.htmlEncode(error.message));
                        return;
                    }
                    var submit = function() {
                        tvheadend.Ajax({
                            url: 'api/mpegts/network/import_dvbi',
                            params: { name: data.name, entries: Ext.encode(data.entries),
                                      max_streams: data.maxStreams,
                                      tag_indexes: Ext.encode(data.tagIndexes) },
                            success: function() {
                                store.reload();
                                Ext.Msg.alert(_('Import DVB-I'),
                                    _('Network imported. Channels appear after successful scans.'));
                            }
                        });
                    };
                    if (data.remote)
                        Ext.Msg.confirm(_('Import DVB-I'),
                            _('Remote timeshift is not supported and will not be imported. Continue?'),
                            function(button) { if (button === 'yes') submit(); });
                    else
                        submit();
                };
                reader.readAsText(input.files[0], 'UTF-8');
            };
            input.click();
        }
    };

    function selected(s, abuttons) {
        abuttons.scan.setDisabled(!s || s.length <= 0);
    }

    tvheadend.idnode_grid(panel, {
        id: 'mpegts_network',
        url: 'api/mpegts/network',
        titleS: _('Network'),
        titleP: _('Networks'),
        iconCls: 'networks',
        tabIndex: index,
        tbar: [scanButton, importButton],
        add: {
            titleS: _('Network'),
            select: {
                label: _('Type'),
                store: tvheadend.network_builders,
                fullRecord: true,
                displayField: 'caption',
                valueField: 'class'
            },
            create: {
                url: 'api/mpegts/network/create'
            }
        },
        del: true,
        selected: selected,
        sort: {
            field: 'networkname',
            direction: 'ASC'
        }
    });
};

tvheadend.muxes = function(panel, index)
{
    tvheadend.idnode_grid(panel, {
        url: 'api/mpegts/mux',
        titleS: _('Mux'),
        titleP: _('Muxes'),
        iconCls: 'muxes',
        tabIndex: index,
        hidemode: true,
        add: {
            titleS: _('Mux'),
            select: {
                label: _('Network'),
                store: tvheadend.network_list,
                valueField: 'key',
                displayField: 'val',
                clazz: {
                    url: 'api/mpegts/network/mux_class'
                }
            },
            create: {
                url: 'api/mpegts/network/mux_create'
            }
        },
        del: true,
        lcol: [
            {
                width: 50,
                header: _('Play'),
                tooltip: _('Play'),
                renderer: function(v, o, r) {
                    var title = r.data['name'];
                    if (r.data['network']) {
                        if (title) title += ' / ';
                        title += r.data['network'];
                    }
                    return tvheadend.playLink('stream/mux/' + r.id, title);
                }
            }
        ],
        sort: {
            field: 'name',
            direction: 'ASC'
        }
    });
};

tvheadend.show_service_streams = function(data) {
    var i, j;
    var html = '';

    function hexstr(d) {
        return ('0000' + d.toString(16)).slice(-4);
    }

    function hexstr6(d) {
        return ('000000' + d.toString(16)).slice(-6);
    }

    function fixstr(d) {
        var r = d.toString();
        var l = r.length;
        var i;
        for (i = l; i < 5; i++) {
            r = '&nbsp;' + r;
        }
        return r;
    }

    function header() {
        html += '<table style="font-size:8pt;font-family:monospace;padding:2px"';
        html += '<tr>';
        html += '<th style="width:50px;font-weight:bold">' + _('Index') + '</th>';
        html += '<th style="width:120px;font-weight:bold">' + _('PID') + '</th>';
        html += '<th style="width:100px;font-weight:bold">' + _('Type') + '</th>';
        html += '<th style="width:75px;font-weight:bold">' + _('Language') + '</th>';
        html += '<th style="width:*;font-weight:bold">' + _('Details') + '</th>';
        html += '</tr>';

    }

    function footer() {
        html += '</table>';
    }

    function single(s) {
        html += '<tr><td colspan="5">' + s + '</td></tr>';
    }

    function stream(s) {
        var d = '&nbsp;';
        var p = '0x' + hexstr(s.pid) + '&nbsp;/&nbsp;' + fixstr(s.pid);

        html += '<tr>';
        html += '<td>' + (s.index > 0 ? s.index : '&nbsp;') + '</td>';
        html += '<td>' + p + '</td>';
        html += '<td>' + tvheadend.htmlEncode(s.type) + '</td>';
        html += '<td>' + (s.language ? tvheadend.htmlEncode(s.language) : '&nbsp;') + '</td>';
        if (s.type === 'CA' || s.type === 'CAT') {
            d = _('CAIDS: ');
            if (s.caids === undefined) {
                d += '<em>none</em>';
            } else {
                for (j = 0; j < s.caids.length; j++) {
                    if (j > 0)
                        d += ', ';
                    d += hexstr(s.caids[j].caid) + ':';
                    d += hexstr6(s.caids[j].provider);
                }
            }
        }
        html += '<td>' + d + '</td>';
        html += '</tr>';
    }

    header();
    if (data.streams.length) {
        for (i = 0; i < data.streams.length; i++)
            stream(data.streams[i]);
    } else
        single(_('None'));
    footer();

    single('<h3>' + _('After filtering and reordering (without PCR and PMT)') + '</h3>');

    header();
    if (data.fstreams.length)
        for (i = 0; i < data.fstreams.length; i++)
            stream(data.fstreams[i]);
    else
        single(_('None'));
    footer();

    if (data.hbbtv) {
        html += '<h3>' + _('HbbTv') + '</h3>';
        html += '<table style="font-size:8pt;font-family:monospace;padding:2px"';
        html += '<tr>';
        html += '<th style="width:50px;font-weight:bold">' + _('Section') + '</th>';
        html += '<th style="width:50px;font-weight:bold">' + _('Language') + '</th>';
        html += '<th style="width:200px;font-weight:bold">' + _('Name') + '</th>';
        html += '<th style="width:310px;font-weight:bold">' + _('Link') + '</th>';
        html += '</tr>';
        for (var sect in data.hbbtv) {
            for (var appidx in data.hbbtv[sect]) {
                var app = data.hbbtv[sect][appidx];
                if (!app.title) continue;
                for (var titleidx = 0; titleidx < app.title.length; titleidx++) {
                    var title = app.title[titleidx];
                    html += '<tr>';
                    /* the applications are what the broadcast signals:
                     * texts, and a link only to what is a web address */
                    var url = tvheadend.htmlEncode(app.url);
                    html += '<td>' + tvheadend.htmlEncode(sect) + '</td>';
                    html += '<td>' + tvheadend.htmlEncode(title.lang) + '</td>';
                    html += '<td>' + tvheadend.htmlEncode(title.name) + '</td>';
                    if (/^https?:\/\//i.test(app.url || ''))
                        html += '<td><a href="' + url + '" target="_blank" rel="noopener noreferrer">' + url + '</a></td>';
                    else
                        html += '<td>' + url + '</td>';
                    html += '</tr>';
                }
            }
        }
        html += '</table>';
    }

    var win = new Ext.Window({
        title: _('Service details for') + ' ' + tvheadend.htmlEncode(data.name),
        iconCls: 'info',
        layout: 'fit',
        width: 650,
        height: 400,
        plain: true,
        bodyStyle: 'padding: 5px',
        html: html,
        autoScroll: true,
        autoShow: true
    });
    win.show();
};

tvheadend.services = function(panel, index)
{
    function builder(conf) {
        var mapButton = {
            name: 'map',
            builder: function() {
                var m = new Ext.menu.Menu()
                m.add({
                    name: 'mapsel',
                    tooltip: _('Map selected services to channels'),
                    iconCls: 'clone',
                    text: _('Map selected services'),
                });
                m.add({
                    name: 'mapall',
                    tooltip: _('Map all services to channels'),
                    iconCls: 'clone',
                    text: _('Map all services'),
                });
                return new Ext.Toolbar.Button({
                    tooltip: _('Map services to channels'),
                    iconCls: 'clone',
                    text: _('Map services'),
                    menu: m,
                    disabled: false
                });
            },
            callback: {
                mapall: tvheadend.service_mapper_all,
                mapsel: tvheadend.service_mapper_sel,
            }
        };
        
        var selected = function(s, abuttons)
        {
            if (s.getCount() > 0)
                abuttons.map.setText(_('Map Selected'));
            else
                abuttons.map.setText(_('Map All'));
        };

        var unseencb = function(type) {
            tvheadend.Ajax({
                url: 'api/service/removeunseen',
                params: {
                    type: type,
                },    
                success: function(d) {
                    store.reload();
                }
            });
        };

        var maintenanceButton = {
            name: 'misc',
            builder: function() {
                var m = new Ext.menu.Menu()
                m.add({
                    name: 'rmunsnpat',
                    tooltip: _('Remove old services marked as missing in PAT/SDT which were not detected more than 7 days (last seen column)'),
                    iconCls: 'remove',
                    text: _('Remove unseen services (PAT/SDT) (7 days+)'),
                });
                m.add({
                    name: 'rmunsn',
                    tooltip: _('Remove old services which were not detected more than 7 days (last seen column)'),
                    iconCls: 'remove',
                    text: _('Remove all unseen services (7 days+)'),
                });
                return new Ext.Toolbar.Button({
                    tooltip: _('Maintenance operations'),
                    iconCls: 'wrench',
                    text: _('Maintenance'),
                    menu: m,
                    disabled: false
                });
            },
            callback: {
                rmunsnpat: function() { unseencb('pat'); },
                rmunsn: function() { unseencb(''); }
            }
        };

        var actions = new Ext.ux.grid.RowActions({
            header: _('Details'),
            width: 10,
            actions: [{
                    iconCls: 'info',
                    qtip: _('Detailed stream info'),
                    cb: function(grid, rec, act, row, col) {
                        Ext.Ajax.request({
                            url: 'api/service/streams',
                            params: {
                                uuid: rec.id
                            },
                            success: function(r, o) {
                                var d = Ext.util.JSON.decode(r.responseText);
                                tvheadend.show_service_streams(d);
                            }
                        });
                    }
            }],
            destroy: function() {
            }
        });
        conf.tbar = [mapButton, maintenanceButton];
        conf.selected = selected;
        conf.lcol[1] = actions;
        conf.plugins = [actions];
    }
    function destroyer(conf) {
        delete conf.tbar;
        delete conf.plugins;
        conf.lcol[1] = {};
        conf.selected = null;
    }
    tvheadend.idnode_grid(panel, {
        id: 'services',
        url: 'api/mpegts/service',
        titleS: _('Service'),
        titleP: _('Services'),
        iconCls: 'services',
        tabIndex: index,
        hidemode: true,
        add: false,
        del: true,
        lcol: [
            {
                width: 50,
                header: _('Play'),
                tooltip: _('Play'),
                renderer: function(v, o, r) {
                    var title = r.data['svcname'];
                    if (r.data['provider']) {
                        if (title) title += ' / ';
                        title += r.data['provider'];
                    }
                    return tvheadend.playLink('stream/service/' + r.id, title);
                }
            },
            {
                /* placeholder for actions */
            }
        ],
        sort: {
            field: 'svcname',
            direction: 'ASC'
        },
        builder: builder,
        destroyer: destroyer
    });
};

tvheadend.mux_sched = function(panel, index)
{
    tvheadend.idnode_grid(panel, {
        url: 'api/mpegts/mux_sched',
        titleS: _('Mux Scheduler'),
        titleP: _('Mux Schedulers'),
        iconCls: 'muxSchedulers',
        tabIndex: index,
        uilevel: 'expert',
        hidemode: true,
        add: {
            url: 'api/mpegts/mux_sched',
            titleS: _('Mux Scheduler'),
            create: {
                url: 'api/mpegts/mux_sched/create'
            }
        },
        del: true
    });
};
