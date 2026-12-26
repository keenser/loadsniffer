function urlcfg(callback) {
    let urllocation = window.location;
    if ( urllocation.protocol == "chrome-extension:" ) {
        chrome.storage.sync.get({
            mrcserver: 'http://localhost:8883'
        }, function(items) {
            callback(new URL(items.mrcserver));
        });
    }
    else {
        callback(urllocation);
    }
}

function MRCServer(url, handler) {
    let mrc = {};
    let doclose = false;
    let websocket = null ;
    let uid = 1;
    let callback_pool = {};
    mrc.url = url;
    mrc.disconnect = function() {
        doclose = true;
        console.log('websocket disconnect', websocket);
        websocket && websocket.close && websocket.close();
    }
    mrc.connect = function(opencallback, closecallback) {
        doclose = false;
        mrc.url(function(url) {
        wsurl = new URL('/ws', url);
        wsurl.protocol = 'ws:';
        console.log('wsurl', wsurl);
        websocket = new WebSocket(wsurl);
        websocket.binaryType = "arraybuffer";
        websocket.onopen = opencallback;
        websocket.onclose = function(evt) {
            if (closecallback) {
                closecallback();
            }
            if (!doclose) {
                setTimeout(function() {
                    mrc.connect(opencallback, closecallback);
                }, 2000);
            }
        }
        websocket.onmessage = function(data) {
            console.debug('websocket <', data);
            let jsondata = JSON.parse(data.data);
            if (jsondata['_uid'] !== undefined) {
                callback_pool[jsondata['_uid']](jsondata);
                delete callback_pool[jsondata['_uid']];
            } else if (handler) {
                handler(jsondata);
            }
        }
        });
    }
    mrc.sendMessage = function(data, callback) {
        if (websocket && websocket.readyState == 1) {
            console.debug('websocket >', data);
            let senddata = data;
            if (callback !== undefined) {
                let currentid = uid++;
                senddata['_uid'] = currentid;
                callback_pool[currentid] = callback;
            }
            websocket.send(JSON.stringify(data));
        }
    }
    return mrc;
}
var mrc = new MRCServer(urlcfg, function(message) {
    console.log("ws message", message);
    if (message.action == 'btstatus') {
        UpdateBTStatus(message.response);
    } else if (message.action == 'upnpstatus') {
        UpdateUPNPStatus(message.response);
    } else if (message.action == 'progressupdate') {
        UpdateProgress(message.response);
    }
});

var sendMessage = mrc.sendMessage;
var onStartupOrOnInstalledListener = function() {
    console.log("onStartupOrOnInstalledListener");
    mrc.connect(function() {
        console.log('mrc connected');
        mrc.sendMessage({
            action: 'btstatus',
        });
        mrc.sendMessage({
            action: 'upnpstatus',
        });
    },
    function() {
        console.log('mrc disconnected');
        UpdateUPNPStatus(null);
    });

    document.addEventListener('keydown', function(e) {
        let video = document.getElementById("video");
        if (!e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey && video.src) {
            switch(e.keyCode){
                case 70:
                    if(document.fullscreenElement) {
                         document.exitFullscreen();
                    } else {
                         video.requestFullscreen();
                         video.focus();
                    }
                    break;
            }
        }
    }, false);
}
var copyToClipboard = function (str) {
    document.oncopy = function(event) {
        event.clipboardData.setData('text/plain', str);
        event.preventDefault();
    }
    document.execCommand("Copy", false, null );
}

var fetchSimilarHeaders = function(url, callback) {
    let request = new XMLHttpRequest();
    request.onreadystatechange = function () {
        if (request.readyState === XMLHttpRequest.DONE) {
            //
            // The following headers may often be similar
            // to those of the original page request...
            //
            if (callback && typeof callback === 'function') {
                let headers = request.getAllResponseHeaders();
                let arr = headers.trim().split(/[\r\n]+/);
                let headerMap = {};
                arr.forEach(function (line) {
                    let parts = line.split(': ');
                    let header = parts.shift();
                    let value = parts.join(': ');
                    headerMap[header] = value;
                });

                callback(headerMap);
            }
        }
    };

    request.open('HEAD', url, true);
    request.send(null);
}

var vlcurl = function(url, type) {
    switch (navigator.platform) {
        case "iPad":
            return "vlc-x-callback://x-callback-url/stream?url=" + encodeURIComponent(url);
            break;
        case "Linux armv7l":
        case "Linux armv8l":
        case "Linux aarch64":
            return "intent://" + url.host + url.pathname + "#Intent;action=android.intent.action.VIEW;scheme=" + url.protocol.slice(0, -1) + ";type=" + type + ";end";
            break;
	default:
            return "vlc://" + url;
    }
}
var addSingleLink = function(line, textcontent, url, title, cookie, localurl, id, progress) {
    let span = document.createElement("span");
    let progress_span = document.createElement("span");
    let relativeurl = url;
    let relative = false;

    if (localurl) {
        relative = true;
        relativeurl = new URL(url, localurl);
    }

    progress_span.style.width = progress + '%';
    if (id) {
        progress_span.id = 'progress_' + id;
    }
    span.textContent = textcontent;
    span.className = 'title';
    span.title = relativeurl;
    span.addEventListener('click', function(e) {
	if (sendMessage !== undefined) {
            sendMessage({
                action: "transporturi",
                request: {
                    title: title,
                    cookie: cookie,
                    url: url,
                    relative: relative
                }
            });
	}
        copyToClipboard(relativeurl);
        let video = document.getElementById("video");
        if(video !== undefined && video.classList.contains('active')) {
            fetchSimilarHeaders(url, function(headers) {
                video.setAttribute('src', relativeurl);
                video.setAttribute('type', headers['content-type']);
            });
            video.focus();
        }
        let vlc = document.getElementById("vlcurl");
        if(vlc !== undefined) {
            fetchSimilarHeaders(url, function(headers) {
                vlccallback = vlcurl(relativeurl, headers['content-type']);
                vlc.setAttribute('href', vlccallback);
                vlc.textContent = textcontent;
                vlc.addEventListener('click',
                function(e) {
                    if(video !== undefined) {
                        video.pause();
                    }
                });
            });
        }
    });
    span.appendChild(progress_span);
    line.appendChild(span);
}
var addLine = function(container, linkSource) {
    let line = document.createElement("div");
    let textcontent = linkSource.src + ': ' + linkSource.title || linkSource.url;
    addSingleLink(line, textcontent, linkSource.url, linkSource.title || linkSource.url, linkSource.cookie, null, null, 0);
    if (linkSource.bitrate !== undefined) {
        for (let i = 0; i < linkSource.bitrate.length; i++) {
            addSingleLink(line, linkSource.bitrate[i].bitrate || i + 1, linkSource.bitrate[i].url, linkSource.title || linkSource.url, linkSource.bitrate[i].cookie, null, null, 0);
        }
    }
    container.insertBefore(line, container.firstChild);
}
var addLinks = function(videoLinks) {
    let container = document.getElementById("content");
    for (let i = 0; i < videoLinks.length; ++i) {
        addLine(container, videoLinks[i]);
    }
}
var UpdateUPNPStatus = function(data) {
    let container = document.getElementById("upnp");
    container.textContent = '';

    let refresh = document.createElement("span");
    refresh.textContent = '⟳';
    refresh.title = 'refresh';
    refresh.className = 'btn';
    refresh.addEventListener('click',
    function(e) {
        if(sendMessage !== undefined) {
            sendMessage({
                action: "refresh"
            });
        }
    });

    container.appendChild(refresh);

    if (data && data.devices && data.devices.length > 1) {
        let picker = document.createElement("select");
        picker.className = 'picker';
        for (let i = 0; i < data.devices.length; i++) {
            let opt = document.createElement("option");
            opt.value = data.devices[i].udn;
            opt.textContent = data.devices[i].name;
            opt.selected = data.devices[i].udn === data.udn;
            picker.appendChild(opt);
        }
        picker.addEventListener('change', function(e) {
            if (sendMessage !== undefined) {
                sendMessage({
                    action: "selectrenderer",
                    request: {
                        udn: picker.value
                    }
                });
            }
        });
        container.appendChild(picker);
    }

    if (data && data.udn) {
        let text = '';
        let stat = document.createElement("span");
        text = data.device;
        if (data.state) {
            text = text + '[' + data.state + ']';
        }
        stat.textContent = text;
        stat.className = 'status';

        let play = document.createElement("span");
        play.textContent = '►';
        play.title = 'play';
        play.className = 'btn';
        play.addEventListener('click',
        function(e) {
            if(sendMessage !== undefined) {
                sendMessage({
                    action: "play"
                });
            }
        });

        let pause = document.createElement("span");
        pause.textContent = '❙❙';
        pause.title = 'pause';
        pause.className = 'btn';
        pause.addEventListener('click',
        function(e) {
            if(sendMessage !== undefined) {
                sendMessage({
                    action: "pause"
                });
            }
        });

        let stop = document.createElement("span");
        stop.textContent = '◼';
        stop.title = 'stop';
        stop.className = 'btn';
        stop.addEventListener('click',
        function(e) {
            if(sendMessage !== undefined) {
                sendMessage({
                    action: "stop"
                });
            }
        });
        container.appendChild(play);
        container.appendChild(pause);
        container.appendChild(stop);
        container.appendChild(stat);
        if (data.item.length > 0) {
            let media = document.createElement("span");
            media.className = 'media';
            media.textContent = data.item[0].title;
            container.appendChild(media);
        }

        let video = document.getElementById("video")
        if(video !== undefined) {
            video.className = 'hided';
            video.pause()
        }
    }
    else {
        let video = document.getElementById("video")
        if(video !== undefined && video !== null) {
            // Replace the whole class list so 'active' is the ONLY class.
            // Using classList.add() here would leave the previous 'hided'
            // class in place (it was set via className = 'hided' above),
            // and since .hided is declared after .active in the stylesheet
            // it wins, keeping the video invisible after switching to Local.
            video.className = 'active';
        }
    }
}

var bthiddenlist = {}

var UpdateBTStatus = function(data) {
    urlcfg(function(localurl) {
    let hiddenlist = {}
    let container = document.getElementById("bt");
    container.textContent = '';
    for (let i = 0; i < data.length; i++) {
        let title = document.createElement("span");
        title.textContent = data[i].title;

        let recheck = document.createElement("span");
        recheck.textContent = '⟳';
        recheck.title = 'Recheck ' + data[i].title;
        recheck.addEventListener('click',
        function(e) {
            if (sendMessage !== undefined) {
                sendMessage({
                    action: "recheck",
                    request: {
                        url: data[i].info_hash
                    }
                });
            }
        });

        let remove = document.createElement("span");
        remove.textContent = '✕';
        remove.title = 'Remove ' + data[i].title;
        remove.addEventListener('click',
        function(e) {
            if (sendMessage !== undefined) {
                sendMessage({
                    action: "rm",
                    request: {
                        url: data[i].info_hash
                    }
                });
            }
        });

        let load = document.createElement("span");
	load.textContent = '⇩';
        load.title = 'Download all files from ' + data[i].title;
        load.addEventListener('click',
        function(e) {
            if (sendMessage !== undefined) {
                sendMessage({
                    action: "load",
                    request: {
                        hash: data[i].info_hash
                    }
                });
            }
        });

        let head = document.createElement("div");
        head.appendChild(title);
        head.appendChild(load);
        head.appendChild(recheck);
        head.appendChild(remove);

        let files = document.createElement("div");
        for (let f = 0; f < data[i].files.length; f++) {
            if (data[i].files[f].title !== undefined) {
                addSingleLink(files, data[i].files[f].title, data[i].files[f].url, data[i].files[f].title, null, localurl, data[i].info_hash + '_' + data[i].files[f].id, data[i].files[f].progress);
            }
        }
        if (bthiddenlist[data[i].info_hash] !== undefined) {
            files.className = bthiddenlist[data[i].info_hash];
            hiddenlist[data[i].info_hash] = bthiddenlist[data[i].info_hash];
        }
        else {
            files.className = 'hided';
            hiddenlist[data[i].info_hash] = 'hided';
        }
        title.addEventListener('click',
        function(e) {
            if (files.className === 'hided') {
                files.className = 'active';
                bthiddenlist[data[i].info_hash] = 'active';
            }
            else {
                files.className = 'hided';
                bthiddenlist[data[i].info_hash] = 'hided';
            }
        });
        let torrent = document.createElement("div");
        torrent.className = 'torrent';
        torrent.id = data[i].info_hash;
        torrent.appendChild(head);
        torrent.appendChild(files);
        container.appendChild(torrent);
    }
    bthiddenlist = hiddenlist;
    });
}

var UpdateProgress = function(data) {
    for (let info_hash in data) {
        for(let num in data[info_hash]) {
            let progress = document.getElementById('progress_' + info_hash + '_' + num);
            if (progress) {
                progress.style.width = data[info_hash][num] + '%';
            }
        }
    }
}
