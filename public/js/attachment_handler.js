//#region UPLOAD FILE
const uploadQueues = new Map();

// Trigger click on the file input element
function selectFile(sender) {
    const inputContainer = sender.closest(".input-container");
    const fileInput = inputContainer.querySelector('.file-upload-input');
    if (fileInput) {
        fileInput.click();
    }
    else{
        console.error("Could not get fileinput");
    }
}


function initFileUploader(inputField) {

    const overlay = inputField.querySelector('.drag-drop-overlay');
    const fileInput = inputField.querySelector('.file-upload-input');
    const input = inputField.querySelector('.input');
    const ctrls = inputField.querySelector('.input-controls');
    let dragCounter = 0;

    // Drag and drop handling
    inputField.addEventListener('dragover', function(e) {
        e.preventDefault();
        e.stopPropagation();
    });

    inputField.addEventListener('dragenter', function(e) {
        e.preventDefault();
        e.stopPropagation();

        dragCounter++;
        ctrls.classList.add('minimized');
        overlay.style.display = 'flex';
    });

    inputField.addEventListener('dragleave', function(e) {
        e.preventDefault();
        e.stopPropagation();

        dragCounter--;
        // Only hide if all drags have left this element
        if (dragCounter === 0) {
            ctrls.classList.remove('minimized');
            overlay.style.display = 'none';
        }
    });

    inputField.addEventListener('drop', function(e) {
        e.preventDefault();
        e.stopPropagation();

        dragCounter = 0;
        overlay.style.display = 'none';
        handleSelectedFiles(e.dataTransfer.files, input);

    });

    // File input button handling
    if (fileInput) {
        fileInput.addEventListener('change', function(e) {
            handleSelectedFiles(this.files, input);
            queueAnchoredAnnouncements('FileUpload');
            this.value = '';
        });
    }

}


/*
 * Whether the user may attach this file.
 *
 * The extension decides, against the list the server injected - the converter's
 * own formats minus the archives and whatever an admin turned off. The browser
 * MIME is only a fallback for a file without an extension; it is empty for most
 * of these formats and 'application/zip' for every Office or EPUB file.
 */
function isUploadable(file) {
    const formats = window.uploadFormats;
    const extensions = formats?.extensions || [];

    // No list injected (an older page, a converter that never answered): leave
    // the decision to the server rather than refusing everything.
    if (extensions.length === 0) {
        return true;
    }

    const extension = extensionOf(file.name);
    if (extension) {
        return extensions.includes(extension);
    }

    return !!file.type && Object.values(formats.mimes || {}).includes(file.type.toLowerCase());
}

// Handle files from drag-drop or file picker
async function handleSelectedFiles(files, inputField) {
    const input_id = inputField.id;
    const attachmentContainer = inputField.querySelector('.file-attachments');

    if (!files || files.length === 0) return;

    const maxMB = window.attachmentMaxMb || 20;
    const maxFileSize = maxMB * 1024 * 1024;

    // Convert FileList to Array and process all files in parallel
    Array.from(files).map(async file => {
        // File type validation
        if (!isUploadable(file)) {
            const extension = extensionOf(file.name);
            showFeedbackMsg(inputField, 'error', `${translation.Input_Err_NotSupported} ${extension ? '.' + extension : file.type}`);
            return null; // Early exit from this file's processing
        }
        queueAnchoredAnnouncements('FileUpload');


        // File size validation
        if (file.size > maxFileSize) {
            showFeedbackMsg(inputField, 'error',  `${translation.Input_Err_MaxSize} ${maxMB}`);
            return null;
        }

        if(!checkFilterCombination(input_id, getFilterFromMime(file.type, file.name))){
            showFeedbackMsg(inputField, 'error', `${translation.Input_Err_FilterConflict}`)
            return;
        }

        // Prepare file for upload
        const fileData = createFileStruct(file);
        const atchThumb = createAttachmentThumbnail(fileData, 'input');

        // Add to file preview container
        if(!attachmentContainer.classList.contains('active')){
            attachmentContainer.classList.add('active');
        }

        //create a file queue
        if (!uploadQueues.has(input_id)) {
            uploadQueues.set(input_id, []);
        }
        attachmentContainer.querySelector('.attachments-list').appendChild(atchThumb);

        uploadQueues.get(input_id).push({ fileData });

        setAttachmentsFilter(input_id);

    });
}

/**
 * Puts an already stored file into an input's attachment queue, as a normal
 * attachment the user can remove. Used for generated images, which are persisted
 * the moment they are created.
 *
 * @param {{uuid: string, name: string, mime: string, url: string}} fileData
 */
function attachStoredFile(inputField, fileData) {
    // Callers hand in either the .input container or the .input-field textarea
    // inside it. The queue is keyed by the container's id and the thumbnails
    // live in the container, so normalise to it.
    const input = inputField?.closest('.input');
    if (!input || !fileData?.uuid) {
        return null;
    }

    const input_id = input.id;
    const attachmentContainer = input.querySelector('.file-attachments');
    if (!attachmentContainer) {
        return null;
    }

    if (!uploadQueues.has(input_id)) {
        uploadQueues.set(input_id, []);
    }

    const queue = uploadQueues.get(input_id);
    if (queue.some(item => item.fileData.uuid === fileData.uuid)) {
        return null;
    }

    // tempId mirrors the uuid: the thumbnail keys off uuid while the queue is
    // searched by tempId, so they have to agree for removal to work.
    const storedFileData = {
        tempId: fileData.uuid,
        uuid: fileData.uuid,
        name: fileData.name || 'generated_image.png',
        mime: fileData.mime || 'image/png',
        url: fileData.url,
        size: 0,
        status: 'complete',
        stored: true,
    };

    const thumbnail = createAttachmentThumbnail(storedFileData, 'input');

    if (!attachmentContainer.classList.contains('active')) {
        attachmentContainer.classList.add('active');
    }
    attachmentContainer.querySelector('.attachments-list').appendChild(thumbnail);

    // After appending: updateFileStatus() looks the thumbnail up in the document.
    updateFileStatus(storedFileData.tempId, 'complete');

    queue.push({ fileData: storedFileData });
    setAttachmentsFilter(input_id);

    return storedFileData;
}

/** Drops the stored files that were attached automatically, keeping user picks. */
function removeStoredAttachments(inputField) {
    const input = inputField?.closest('.input');
    const queue = uploadQueues.get(input?.id);
    if (!input || !queue) {
        return;
    }

    // Copied first: removeAtchFromList() splices the queue it is iterating.
    queue
        .filter(item => item.fileData.stored)
        .map(item => item.fileData.tempId)
        .forEach(tempId => removeAtchFromList(tempId, input.id));
}

function setAttachmentsFilter(input_id){
    const attachments = uploadQueues.get(input_id);

    let fileUploadFilterFlag = false;
    let visionFilterFlag = false;
    attachments.forEach(attachment => {
        const type = checkFileFormat(attachment.fileData.mime, attachment.fileData.name);
        // Documents need file_upload, images only need vision - every converter
        // gates images on canProcessImage(), which does not look at file_upload.
        if(type && type !== 'image'){
            fileUploadFilterFlag = true;
            addInputFilter(input_id, 'file_upload');
        }
        if(type === 'image'){
            visionFilterFlag = true;
            addInputFilter(input_id, 'vision');
        }
    });

    if(!visionFilterFlag){
        removeInputFilter(input_id, 'vision');
    }
    if(!fileUploadFilterFlag){
        removeInputFilter(input_id, 'file_upload');
    }
}

// Prepare file for upload by creating needed metadata
function createFileStruct(file) {
    return {
        tempId: generateUniqueId(),
        file: file,
        name: file.name,
        size: file.size,
        // The browser's guess, resolved by extension where it has none: no
        // browser knows .drawio, and an empty mime is refused when the message
        // is sent - the upload itself had long succeeded by then.
        mime: resolveFileMime(file.type, file.name),
        lastModified: file.lastModified,
        status: 'pending' // pending, uploading, complete, error
    };
}



// Add file to the UI for display

function createAttachmentThumbnail(fileData, thumbType) {

    const attachTemp = document.getElementById('attachment-thumbnail-template')
    const attachClone = attachTemp.content.cloneNode(true);
    const attachment = attachClone.querySelector(".attachment");
    attachment.dataset.fileId = fileData.uuid ?? fileData.tempId;
    attachment.dataset.mime = fileData.mime;
    attachment.querySelector('.name-tag').innerText = fileData.name;

    const iconImg = attachment.querySelector('img');
    let imgPreview = '';
    const type = checkFileFormat(fileData.mime, fileData.name);
    switch(type){
        case('image'):
        if(fileData.url){
            imgPreview = fileData.url;
        }
        if (fileData.file) {
            imgPreview = URL.createObjectURL(fileData.file);
        }

        attachment.querySelector('.attachment-icon').classList.add('boarder');
        break;
        case('pdf'):
            imgPreview = '/img/fileformat/pdf.png';
        break;
        case('docx'):
            imgPreview = '/img/fileformat/doc.png';
        break;
        case('text'):
            imgPreview = '/img/fileformat/txt.svg';
        break;
        case('pptx'):
            imgPreview = '/img/fileformat/ppt.svg';
        break;
        case('xlsx'):
            imgPreview = '/img/fileformat/xls.svg';
        break;
        case('audio'):
            imgPreview = '/img/fileformat/audio.svg';
        break;
        case('archive'):
            imgPreview = '/img/fileformat/zip.svg';
        break;
        // A type without its own icon still gets one: an empty src left the
        // chip of a sandbox-built deck as a blank square.
        default:
            imgPreview = '/img/fileformat/file.svg';
        break;
    }


    if(thumbType === 'message'){
        attachment.querySelector('.controls').remove();
        const burgerBtn = attachment.querySelector('.burger-btn')
        burgerBtn.addEventListener('click', ()=> {
            openAttachmentDropDown(burgerBtn, attachment, fileData);
        })

    }
    if(thumbType === 'input'){
        attachment.querySelector('.burger-btn').remove();

    }
    iconImg.setAttribute('src', imgPreview);
    return attachment;
}

async function openAttachmentDropDown(burgerBtn, attachment, fileData) {
    const burgerMenu = document.querySelector('#attachment-menu');

    const openBtn = burgerMenu.querySelector('#open-btn');
    const downloadBtn = burgerMenu.querySelector('#download-btn');
    const removeBtn = burgerMenu.querySelector('#remove-btn');

    // The viewer renders images, PDFs and Word documents and offers every other
    // kind as a download, so it is worth opening for anything with a file behind
    // it. (.burger-item is display:flex, which the hidden attribute would not beat.)
    openBtn.style.display = checkFileFormat(fileData.mime ?? '', fileData.name) ? '' : 'none';


    // Define handlers
    async function openHandler() {
        updateFileStatus(fileData.uuid, 'uploading');
        try {
            if (activeModule === 'chat') {
                await previewFile(attachment, fileData, 'conv');
            }
            if (activeModule === 'groupchat') {
                await previewFile(attachment, fileData, 'room');
            }
        } catch (err) {
            // previewFile has logged it; a broken file must not leave the
            // attachment spinning.
        } finally {
            updateFileStatus(fileData.uuid, 'finished');
        }
    }

    async function downloadHandler() {
        if (activeModule === 'chat') {
            await downloadFile(fileData.uuid, 'conv', fileData.name);
        }
        if (activeModule === 'groupchat') {
            await downloadFile(fileData.uuid, 'room', fileData.name);
        }
    }

    function removeHandler() {
        onDeleteClicked(fileData, attachment);
    }

    // First remove old ones
    openBtn.removeEventListener('click', openBtn._handler);
    downloadBtn.removeEventListener('click', downloadBtn._handler);
    removeBtn.removeEventListener('click', removeBtn._handler);

    // Then assign and store the new ones
    openBtn.addEventListener('click', openHandler);
    openBtn._handler = openHandler;

    downloadBtn.addEventListener('click', downloadHandler);
    downloadBtn._handler = downloadHandler;

    removeBtn.addEventListener('click', removeHandler);
    removeBtn._handler = removeHandler;

    openBurgerMenu("attachment-menu", burgerBtn, true, false, true);
}

async function onDeleteClicked(fileData, attachment){
    const confirmed = await openModal(ModalType.WARNING , translation.Cnf_deleteFile);
    if (!confirmed) {
        return;
    }
    let success;
    if(activeModule === 'chat'){
        success = requestAtchDelete(fileData.uuid, 'conv');
    }
    if(activeModule === 'groupchat'){
        success = requestAtchDelete(fileData.uuid, 'room');
    }
    if(success){
        attachment.remove();
    }
}

// Remove file attachment from UI and storage
function removeAtchFromInputList(providerBtn) {
    const input = providerBtn.closest('.input');
    const fileId = providerBtn.closest('.attachment').dataset.fileId;

    removeAtchFromList(fileId, input.id);
    setAttachmentsFilter(input.id);
}

function removeAtchFromList(fileId, queueId){
    // Remove from UI
    const fileElement = document.querySelector(`.attachment[data-file-id="${fileId}"]`);

    if (fileElement) {
        fileElement.remove();
    }

    // Remove from pending uploads array
    const queue = uploadQueues.get(queueId);

    if (queue) {
        const index = queue.findIndex(item => item.fileData.tempId === fileId);
        if (index !== -1) {
            queue.splice(index, 1);
        }
    }
    setAttachmentsFilter(queueId);

    // If no more attachments, remove container
    const input = document.querySelector(`.input[id="${queueId}"]`);
    const list = input.querySelector('.attachments-list');
    if (list && list.children.length === 0) {
        list.closest('.file-attachments').classList.remove('active');
    }
}


async function requestAtchDelete(fileId, category){
    const url = `/req/${category}/attachment/delete`;
    const csrfToken = document.querySelector('meta[name="csrf-token"]').getAttribute('content');
    try{
        const response = await fetch(url, {
            method: 'DELETE',
            headers: {
                'Content-Type': 'application/json',
                'X-CSRF-TOKEN': csrfToken,
                'Accept': 'application/json',
            },
            body: JSON.stringify({
                'fileId': fileId,
            })
        });
        const data = await response.json();
        if(data.success){
            return true;
        }
        else{
            console.error('Failed to remove attachment: ' + data.err);
            return false;
        }
    }
    catch(err){
        return false;
    }
}




// Update file status in UI
function updateFileStatus(fileId, status) {

    const fileElement = document.querySelector(`.attachment[data-file-id="${fileId}"]`);

    if (!fileElement) return;

    // Remove existing status classes
    fileElement.classList.remove('status-pending', 'status-uploading', 'status-complete', 'status-error', 'status-finished');
    fileElement.classList.add(`status-${status}`);

    // Update any status indicators in the UI
    const statusIndicator = fileElement.querySelector('.status-indicator');
    const stats = statusIndicator.querySelectorAll('.status');
    stats.forEach(stat => {
        stat.style.visibility = "hidden";
    });

    if(status ==='finished'){
        return;
    }

    if (statusIndicator) {
        switch (status) {
            case 'uploading':
                statusIndicator.querySelector('#upload-stat').style.visibility = 'visible'
                break;
            case 'complete':
                statusIndicator.querySelector('#complete-stat').style.visibility = 'visible'
                break;
            case 'error':
                statusIndicator.querySelector('#error-stat').style.visibility = 'visible'
                break;

        }
    }
}



/**
 * Upload all attachments from the queue to the server.
 *
 * @param {string} queueId - The ID of the upload queue.
 * @param {string} category - The category/type of upload.
 * @returns {Promise<array|null>} - List of uploaded file metadata or null.
 */
async function uploadAttachmentQueue(queueId, category, slug = null) {
    console.log('uploading FIle ', queueId, category, slug);
    let url = '';
    if(slug){
        url = `/req/${category}/attachment/upload/${slug}`;
    }
    else{
        url = `/req/${category}/attachment/upload`;
    }
    const attachments = uploadQueues.get(queueId);
    console.log('queue');
    console.log(attachments);

    if (!attachments || attachments.length === 0) return null;

    const uploadedFiles = [];

    const uploadTasks = attachments.map(attachment => {
        // Already stored server-side (a generated image carried over as context),
        // so there is nothing to upload - it only has to be referenced.
        if (attachment.fileData.uuid && !attachment.fileData.file) {
            uploadedFiles.push({
                uuid: attachment.fileData.uuid,
                name: attachment.fileData.name,
                mime: attachment.fileData.mime,
            });
            removeAtchFromList(attachment.fileData.tempId, queueId);
            return Promise.resolve();
        }

        updateFileStatus(attachment.fileData.tempId, 'uploading');

        const upload = uploadFileToServer(attachment.fileData, url, (tempId, status, percent, fileUrl = null) => {
            updateFileStatus(attachment.fileData.tempId, status, fileUrl);
            if(status === 'error'){
                const inputField = document.querySelector(`.input[id="${queueId}"]`);
                showFeedbackMsg(inputField, 'error', translation.Input_Err_UploadFailed);
            }
        });

        const removeBtn = document.querySelector(`.attachment[data-file-id="${attachment.fileData.tempId}"]`).querySelector('.remove-btn');
        removeBtn.addEventListener('click', () => {
            upload.abort();
        });

        return upload.promise
            .then(data => {
                console.log(data)
                attachment.fileData.uuid = data.uuid;
                uploadedFiles.push({
                    uuid: data.uuid,
                    name: attachment.fileData.name,
                    mime: attachment.fileData.mime,
                });
                updateFileStatus(attachment.fileData.tempId, 'complete');
                removeAtchFromList(attachment.fileData.tempId, queueId);
            })
            .catch(error => {
                console.error(`Upload failed for ${attachment.fileData.name}:`, error);
                updateFileStatus(attachment.fileData.tempId, 'error');
                // Optionally handle failed uploads
            });
    });

    await Promise.all(uploadTasks);
    return uploadedFiles;
}
