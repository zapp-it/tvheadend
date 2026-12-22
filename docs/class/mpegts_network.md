<tvh_include>inc/networks_contents</tvh_include>

---

## Overview

A network is the type of carrier for your television signals. Tvheadend
supports several different types of network.

!['Networks' Tab Screenshot](static/img/doc/dvbinputs/dvbinput_networks.png)

---

## Buttons

<tvh_include>inc/buttons</tvh_include>

---

## Import DVB-I

In the classic and Vue web interfaces, **Import DVB-I** uploads a DVB-I 2024
ServiceList and creates a separate IPTV network. RTSP and multicast
transport streams are supported. The importer also reads WBA Tvheadend
metadata for channel numbers, tags, EPG IDs, icons, interfaces, streaming
priority, RTCP, retransmission URLs and service type overrides.
Imported tags with a WBA `sortIndex` update the corresponding channel tag's
sort index. Tags without an index retain their existing value.
Each mux's **Priority** is set to the same value as its imported
**Streaming priority**.
The WBA `maxStreams` attribute sets **Maximum # input streams** before
scanning starts. If it is absent or zero, the network has no stream limit.
The optional `maxTimeout` attribute sets the maximum IPTV scan timeout in
seconds before scanning starts. If absent, it defaults to zero; Tvheadend uses
at least five seconds. It does not change an existing network.
The WBA network settings also configure the provider network name, network ID,
EPG auto-mapping for new channels and whether provider channel numbers are ignored.
The optional `epgScan` attribute controls over-the-air EPG scanning on imported
muxes. If absent, EPG scanning remains enabled. This setting is independent of
EPG source mapping and does not change existing muxes.

In the Vue interface, review and select individual stream variants before
importing. Enabled streams are selected initially; selecting a disabled stream
imports it as enabled. Search filters the preview without changing the selection,
and **Select all streams** and **Clear selection** apply to the entire list.
The preview displays imported stream details in table columns; scroll
horizontally to see all fields. Network settings are expandable above the table.
Cancel closes the preview without creating a network. The classic interface
imports the full list without this selection step.

The network's bouquet maps services to channels after the mux scan
succeeds, including Tvheadend's partial-success result. EPG IDs are
matched against available EPG grabber channels; the import does not
create EPG data. The provider service name remains the name reported by
the stream. Remote timeshift is not imported.

---

## Network types

[Return to the index](class/mpegts_network)

Network type                                        | Description
----------------------------------------------------|-------------------
**C (Cable)**                                       | **Cable TV, delivered via a cable to your house.**
[DVB-C](class/dvb_network_dvbc)                     | Common in most of Europe.
[ISDB-C](class/dvb_network_isdb_c)                  | Common in Brazil and various other countries throughout South America.
[ATSC-C](class/dvb_network_atsc_c)                  | Common in north and central America and parts of south Asia.
**S (Satellite)**                                   | **Satellite, any signal coming in via a dish.**
[DVB-S](class/dvb_network_dvbs)                     | Available worldwide.
[ISDB-S](class/dvb_network_isdb_s)                  | Available worldwide but common in Brazil and various other countries throughout South America.
**T (Terrestrial)**                                 | Over-the-air broadcasts received through a traditional television aerial/antenna.
[DVB-T](class/dvb_network_dvbt)                     | Common in most of Europe.
[ISDB-T](class/dvb_network_isdb_t)                  | Common in Brazil and various other countries throughout South America.
[ATSC-T](class/dvb_network_atsc_t)                  | Common in north and central America.
**IPTV**                                            | **TV over the Internet via your broadband connection.**
[IPTV](class/iptv_network)                          | Manual IPTV input.
[IPTV Automatic Network](class/iptv_auto_network)   | IPTV using a playlist as the source - **Please read *IPTV Automatic Network - Don't Probe Services* below for important information!**  
  
Click the desired network type (to see all available [items](#items).

---

## Force Scanning

Force scanning can take some time. You may continue to use Tvheadend 
while a scan is in progress, but doing so will increase the time needed 
for it to complete. Note that the time required can vary depending on a 
number of factors, such as how many tuners you have available and the 
number of muxes on each.

---

## Service Probing (IPTV only)

Tvheadend will by default probe each playlist entry for service information. 
Some service providers do not allow such probing & will deny (or rate 
limit) access, leading to scan failures. 

To create services without probing, *Service ID* must be set 
(usually to 1) and the *Scan after creation* check box un-ticked. 

Note, the above two settings are only visible with the view level set to 
Expert.

---
