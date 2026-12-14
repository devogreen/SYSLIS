import PageBreadcrumb from "../../components/common/PageBreadCrumb";
import { useEffect, useState, useCallback } from "react";
import { useParams, Link, useNavigate } from "react-router";
import { DemandeQr } from "../../backend/demandeQr/DemandeQr";
import { Users } from "../../backend/users/Users";
import {
    Table,
    TableBody,
    TableCell,
    TableHeader,
    TableRow,
} from "../../components/ui/table"
import { Modal } from "../../components/ui/modal";
import { ProgressSpinner } from "primereact/progressspinner";
import Label from "../../components/form/Label";
import FileInput from "../../components/form/input/FileInput";
import TextArea from "../../components/form/input/TextArea";
import JSZip from "jszip";
import { useDropzone } from "react-dropzone"
import Swal from "sweetalert2";
import SignatureCanvas from "react-signature-canvas";
import { FilesHandler } from "../../backend/filesHandler/FilesHandler";
import { Calendar } from 'primereact/calendar';
import { addLocale } from "primereact/api";
import { set } from "date-fns";

import { PDFDocument } from "pdf-lib";
import { useAuth } from "../../context/AuthContext";
import { R, aUnRole } from "../../roles";

addLocale('fr', {
    firstDayOfWeek: 1,
    dayNames: ['Dimanche', 'Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi'],
    dayNamesShort: ['Dim', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam'],
    dayNamesMin: ['Di', 'Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa'],
    monthNames: ['Janvier', 'Février', 'Mars', 'Avril', 'Mai', 'Juin', 'Juillet', 'Août', 'Septembre', 'Octobre', 'Novembre', 'Décembre'],
    monthNamesShort: ['Jan', 'Fév', 'Mar', 'Avr', 'Mai', 'Juin', 'Juil', 'Aoû', 'Sep', 'Oct', 'Nov', 'Déc']
});

export default function DemandeQrDetails() {
    const demandeData = new DemandeQr()
    const userData = new Users()
    const { id: idDemande } = useParams();
    const userId = localStorage.getItem('id');
    const { user: connecte } = useAuth(); // rôles de la session (voir roles.js)
    const navigate = useNavigate()

    const [loadingData, setLoadingData] = useState(false)
    const [loadingGenerate, setLoadingGenerate] = useState(false)
    const [loadingDownload, setLoadingDownload] = useState(false)
    const [loadingImpression, setLoadingImpression] = useState(false)
    const [loadingLivraison, setLoadingLivraison] = useState(false)
    const [loadingReception, setLoadingReception] = useState(false)
    const [loadingCancel, setLoadingCancel] = useState(false)

    const [dateDemande, setDateDemande] = useState('')
    const [statutDemande, setStatutDemande] = useState('')
    const [statutClass, setStatutClass] = useState('')

    const [isSoumise, setIsSoumise] = useState(false)
    const [isGeneree, setIsGeneree] = useState(false)
    const [isImprimee, setIsImprimee] = useState(false)
    const [isLivree, setIsLivree] = useState(false)
    const [isRecue, setIsRecue] = useState(false)
    const [isReg, setIsReg] = useState(false)

    const [isDemandeur, setIsDemandeur] = useState(false)
    const [isGenerateur, setIsGenerateur] = useState(false)
    const [isImprimeur, setIsImprimeur] = useState(false)
    const [isLivreur, setIsLivreur] = useState(false)
    const [isReceveur, setIsReceveur] = useState(false)

    const [listeDemande, setListeDemande] = useState([])
    const [totalQr, setTotalQr] = useState(0)
    const [totalMarchand, setTotalMarchand] = useState(0)
    const [totalListe, setTotalListe] = useState(0)

    const [isModalGenerationOpen, setIsModalGenerationOpen] = useState(false)
    const [selectedFiles, setSelectedFiles] = useState([])
    const [commentaireGenerator, setCommentaireGenerator] = useState('')
    const [errorGenerate, setErrorGenerate] = useState('')

    const [idGeneration, setIdGeneration] = useState(null)

    const [isModalImpressionOpen, setIsModalImpressionOpen] = useState(false)
    const [isModalReturnFilesOpen, setIsModalReturnFilesOpen] = useState(false)

    const [isUploaded, setIsUploaded] = useState(false)

    const [commentaireImpression, setCommentaireImpression] = useState('')
    const [commentaireReturnFiles, setCommentaireReturnFiles] = useState('')

    const [isModalLivraisonOpen, setIsModalLivraisonOpen] = useState(false)
    const [errorSignLivraison, setErrorSignLivraison] = useState('')
    const [signatureLivraison, setSignatureLivraison] = useState()
    const [commentaireLivraison, setCommentaireLivraison] = useState('')

    const [isModalReceptionOpen, setIsModalReceptionOpen] = useState(false)
    const [errorSignReception, setErrorSignReception] = useState('')
    const [signatureReception, setSignatureReception] = useState()
    const [commentaireReception, setCommentaireReception] = useState('')
    const [idLivraison, setIdLivraison] = useState(null)

    const [commentaireDemandeur, setCommentaireDemandeur] = useState('')
    const [commentaireGenerateur, setCommentaireGenerateur] = useState('')
    const [commentaireImprimeur, setCommentaireImprimeur] = useState('')
    const [commentaireLivreur, setCommentaireLivreur] = useState('')
    const [commentaireReceveur, setCommentaireReceveur] = useState('')

    const [marchandsParType, setMarchandsParType] = useState([])

    const [commentaireRegularisateur, setCommentaireRegularisateur] = useState('')
    const [regularisateurFiles, setRegularisateurFiles] = useState([])

    const [demandeurFiles, setDemandeurFiles] = useState([])

    const [fileId, setFileId] = useState(null);

    const [isModalCancelOpen, setIsModalCancelOpen] = useState(false)

    const [isModalRegLivraisonOpen, setIsModalRegLivraisonOpen] = useState(false)
    const [isModalRegReceptionOpen, setIsModalRegReceptionOpen] = useState(false)

    const [dateDemandeReg, setDateDemandeReg] = useState()
    const [dateLivraisonReg, setDateLivraisonReg] = useState()
    const [dateReceptionReg, setDateReceptionReg] = useState()

    const [loadingExtract, setLoadingExtract] = useState(false)

    const [totalPDFPages, setTotalPDFPages] = useState(0)

    const [totalCaisse, setTotalCaisse] = useState(0)

    const [loadingUpload, setLoadingUpload] = useState(false)

    const [nomDemandeur, setNomDemandeur] = useState('')
    const [nomUpdate, setNomUpdate] = useState('')

    const [dateUpdate, setDateUpdate] = useState('')

    const [isModalSuspensionOpen, setIsModalSuspensionOpen] = useState(false)

    const [messageCancel, setMessageCancel] = useState('')
    const [messageSuspension, setMessageSuspension] = useState('')

    const [errorCancel, setErrorCancel] = useState('')

    const [commentaireAnnulation, setCommentaireAnnulation] = useState('')

    const [isAnnule, setIsAnnule] = useState(false)
    const [annulateur, setAnnulateur] = useState('')
    const [dateAnnulation, setDateAnnulation] = useState('')

    const [errorSuspension, setErrorSuspension] = useState('')

    const [isSuspendue, setIsSuspendue] = useState(false)
    const [commentaireSuspension, setCommentaireSuspension] = useState('')
    const [nomSuspension, setNomSuspension] = useState('')
    const [dateSuspension, setDateSuspension] = useState('')

    const [loadingActions, setLoadingActions] = useState(false)

    const [isSuspendeur, setIsSuspendeur] = useState(false)

    const [isModalAnnulationSuspensionOpen, setIsModalAnnulationSuspensionOpen] = useState(false)

    const formatDate = (isoDate) => {
        const date = new Date(isoDate);
        return date.toLocaleString("fr-FR", {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        });
    };

    const getPdfPageCount = async (file) => {
        const arrayBuffer = await file.arrayBuffer();

        const pdf = await PDFDocument.load(arrayBuffer);

        return pdf.getPageCount();
    };

    useEffect(() => {
        const fetchData = async () => {
            try {
                setLoadingData(true)
                const id = Number(idDemande)
                const demande = await demandeData.getOneDemandeQr(id)
                // console.log(demande)

                const formDemande = demande.forms
                // console.log(formDemande)$
                // if (formDemande.is_deleted) {
                //     Swal.fire({
                //         title: "Demande supprimée",
                //         text: "Cette demande a été supprimée.",
                //         icon: "warning",
                //         confirmButtonColor: "#3085d6",
                //         confirmButtonText: "OK"
                //     });
                //     navigate('/toutes-les-demandes-qr')
                //     return;
                // }

                const listeDemande = JSON.parse(demande.liste_demande)
                setListeDemande(listeDemande)
                setTotalListe(listeDemande.length)
                // console.log(listeDemande)

                const listeDemandeType = [
                    ...new Set(listeDemande.map(item => item.pointMarchand + ' ' + item.typeQr))
                ]
                setMarchandsParType(listeDemandeType)
                // console.log(listeDemandeType)

                const statut = demande.statut
                const classStatut = 'text-center text-sm font-semibold rounded-xl p-0.5 bg-blue-50 text-blue-300'

                const dateDemande = formatDate(formDemande.last_modified_at)
                setDateDemande(dateDemande)

                setNomDemandeur(formDemande.users_forms_created_byTousers.fullname)

                const dateUpdate = formDemande.updated_at ? formatDate(formDemande.updated_at) : null
                setDateUpdate(dateUpdate)
                setNomUpdate(formDemande.users_forms_updated_byTousers?.fullname)

                const quantiteQr = demande.quantite_qr
                setTotalQr(quantiteQr)

                const totalCaisse = listeDemande.reduce((sum, item) => sum + Number(item.quantiteTerminal || 0), 0);
                setTotalCaisse(totalCaisse)

                const quantiteMarchand = demande.quantite_marchand
                setTotalMarchand(quantiteMarchand)

                const rolesId = connecte?.roleList || []

                const indexGeneration = demande.generation_qr.length - 1
                const generation = demande.generation_qr[indexGeneration]
                setIdGeneration(generation?.id)

                const indexImpression = demande.impression_qr.length - 1
                const impression = demande.impression_qr[indexImpression]

                const indexLivraison = demande.livraison_qr.length - 1
                const livraison = demande.livraison_qr[indexLivraison]

                const indexReception = demande.reception_qr.length - 1
                const reception = demande.reception_qr[indexReception]

                const indexAnnulation = demande.retour_demande_qr.filter((item) => { return item.type == 'annulation' }).length - 1
                const annulation = demande.retour_demande_qr[indexAnnulation]

                const indexSuspension = demande.retour_demande_qr.filter((item) => { return item.type == 'suspension' }).length - 1
                const suspension = demande.retour_demande_qr[indexSuspension]

                const regularisation = demande.is_reg
                if (regularisation) {
                    setDateDemandeReg(formDemande.last_modified_at)
                    setIsReg(true)
                    setCommentaireDemandeur(formDemande.commentaire)
                    if (statut == 'soumise') {
                        setStatutDemande('soumise')
                        setStatutClass(classStatut)
                        setIsSoumise(true)
                        if (aUnRole(rolesId, R.LIVRAISON_QR)) {
                            setIsLivreur(true)
                        }
                        if (aUnRole(rolesId, R.DEMANDE_QR)) {
                            setIsDemandeur(true)
                        }
                    }
                    else if (statut == 'livree' && livraison) {
                        setStatutDemande('livrée')
                        setStatutClass('text-center text-xs px-1.5 rounded-xl p-0.5 bg-blue-300 text-blue-600')
                        setIsLivree(true)
                        setIdLivraison(livraison.id)
                        setDateLivraisonReg(livraison.forms.last_modified_at)
                        if (aUnRole(rolesId, R.RECEPTION_QR)) {
                            setIsReceveur(true)
                        }
                    } else if (statut == 'recue' && reception) {
                        setStatutDemande('reçue')
                        setIsRecue(true)
                        setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 bg-green-100 text-green-500')
                    }
                } else {
                    if (statut == 'annulee' || formDemande.is_deleted) {
                        setStatutDemande('annulee')
                        setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 bg-gray-dark text-white')
                        setIsAnnule(true)
                        const formAnnulation = annulation.forms
                        const dateAnnulation = formAnnulation.created_at ? formatDate(formAnnulation.created_at) : null
                        setDateAnnulation(dateAnnulation)
                        setAnnulateur(formAnnulation.nom_user)
                    } else if (statut == 'soumise') {
                        setStatutDemande('soumise')
                        setStatutClass(classStatut)
                        setIsSoumise(true)
                        if (aUnRole(rolesId, R.GENERATEUR_QR)) {
                            setIsGenerateur(true)
                        }
                        if (aUnRole(rolesId, R.DEMANDE_QR)) {
                            setIsDemandeur(true)
                        }

                    } else if (statut == 'generee' && generation) {
                        setStatutDemande('générée')
                        setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 bg-blue-100 text-blue-500')
                        setIsGeneree(true)
                        if (aUnRole(rolesId, R.IMPRESSION_QR)) {
                            setIsImprimeur(true)
                        }
                    } else if (statut == 'imprimee' && impression) {
                        setStatutDemande('imprimée')
                        setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 bg-blue-200 text-blue-500')
                        setIsImprimee(true)
                        if (aUnRole(rolesId, R.LIVRAISON_QR)) {
                            setIsLivreur(true)
                        }
                    } else if (statut == 'livree' && livraison) {
                        setStatutDemande('livrée')
                        setStatutClass('text-center text-xs text-xs px-1.5 rounded-xl p-0.5 bg-blue-300 text-blue-600')
                        setIsLivree(true)
                        setIdLivraison(livraison.id)
                        if (aUnRole(rolesId, R.RECEPTION_QR)) {
                            setIsReceveur(true)
                        }
                    } else if (statut == 'recue' && reception) {
                        setStatutClass('text-center text-xs font-semibold rounded-xl p-0.5 bg-green-100 text-green-500')
                        setStatutDemande('reçue')
                        setIsRecue(true)
                    } else if (statut == 'suspendue') {
                        setStatutDemande('suspendue')
                        setStatutClass("text-center text-xs font-semibold rounded-xl p-0.5 bg-red-100 text-red-500")
                        setIsSuspendue(true)
                        if (aUnRole(rolesId, R.DEMANDE_QR)) {
                            setIsDemandeur(true)
                        }
                        const formSuspension = suspension.forms
                        const dateSuspension = formSuspension.created_at ? formatDate(formSuspension.created_at) : null
                        setDateSuspension(dateSuspension)
                        setNomSuspension(formSuspension.nom_user)

                        setCommentaireSuspension(suspension?.forms.commentaire)
                        const isSus = parseInt(userId) === formSuspension.created_by ? true : false
                        setIsSuspendeur(isSus)
                    }
                    if (generation && (statut == 'generee' || statut == 'imprimee' || statut == 'livree' || statut == 'recue')) {
                        if (aUnRole(rolesId, R.TELECHARGER_QR)) {
                            setIsUploaded(true)
                        }
                    }
                }

                setCommentaireDemandeur(formDemande.commentaire)
                setCommentaireGenerateur(generation?.forms.commentaire)
                setCommentaireImprimeur(impression?.forms.commentaire)
                setCommentaireLivreur(livraison?.forms.commentaire)
                setCommentaireReceveur(reception?.forms.commentaire)
                setCommentaireAnnulation(annulation?.forms.commentaire)

                const allFiles = await demandeData.getAllFormFiles(formDemande.id)
                const regFiles = allFiles.filter((item) => {
                    return item.role == 'regularisateur'
                })
                setRegularisateurFiles(regFiles)
                const dFiles = allFiles.filter((item) => {
                    return item.role == 'demandeur'
                })
                setDemandeurFiles(dFiles)

            } catch (error) {
                console.log("Error fetchind data ", error)
            } finally {
                setLoadingData(false)
            }
        };
        fetchData()
    }, [])

    const onDrop = useCallback(async (acceptedFiles) => {
        const updatedFiles = [...selectedFiles];
        let totalPages = 0
        setLoadingUpload(true)
        for (const file of acceptedFiles) {

            // Handle ZIP files
            if (file.type === "application/zip" || file.name.endsWith(".zip")) {
                try {
                    const zip = await JSZip.loadAsync(file);

                    const extractedFiles = await Promise.all(
                        Object.keys(zip.files).map(async (filename) => {
                            const zipEntry = zip.files[filename];

                            if (!zipEntry.dir) {
                                const blob = await zipEntry.async("blob");

                                return new File([blob], filename, {
                                    type: blob.type,
                                });
                            }

                            return null;
                        })
                    );

                    for (const extractedFile of extractedFiles) {
                        let pages = 0
                        if (!extractedFile) continue;

                        // Only process PDFs
                        if (extractedFile.name.endsWith(".pdf")) {
                            pages = await getPdfPageCount(extractedFile);
                            totalPages += pages;
                            console.log(
                                `${extractedFile.name} -> ${pages} pages`
                            );
                        }

                        if (
                            !updatedFiles.find(
                                (f) =>
                                    f.name === extractedFile.name &&
                                    f.size === extractedFile.size
                            )
                        ) {
                            updatedFiles.push({
                                file: extractedFile,
                                pageCount: pages,
                            });
                        }
                    }

                } catch (error) {
                    console.error("ZIP extraction error:", error);

                    Swal.fire({
                        title: "Attention",
                        text: "Erreur d'extraction de fichiers !",
                        icon: "warning",
                    });
                }

            } else {
                let pages = 0
                // Normal PDF file
                if (file.name.endsWith(".pdf")) {
                    pages = await getPdfPageCount(file);
                    totalPages += pages;
                    console.log(`${file.name} -> ${pages} pages`);
                }

                if (
                    !updatedFiles.find(
                        (f) => f.name === file.name && f.size === file.size
                    )
                ) {
                    updatedFiles.push({
                        file: file,
                        pageCount: pages,
                    });
                }
            }
        }
        setSelectedFiles(updatedFiles);
        setTotalPDFPages(totalPages);
        setLoadingUpload(false)

    }, [selectedFiles, totalPDFPages]);

    const { getRootProps, getInputProps } = useDropzone({
        onDrop,
        multiple: true,
    });

    const handleDeleteFile = (indexToRemove) => {
        setSelectedFiles((prev) =>
            prev.filter((_, index) => index !== indexToRemove)
        );

        const element = selectedFiles.at(indexToRemove)
        setTotalPDFPages((prev) => prev - element.pageCount)
    };

    const handleSingleFile = async (id) => {
        try {
            setFileId(id)
            const service = new FilesHandler();
            const response = await service.downloadFile(id);

            const url = window.URL.createObjectURL(response.data);

            const a = document.createElement("a");
            a.href = url;

            // Extract filename from headers if backend sends it
            const contentDisposition = response.headers["content-disposition"];
            let fileName = "download";

            if (contentDisposition) {
                const match = contentDisposition.match(/filename="?(.+)"?/);
                if (match?.[1]) fileName = match[1];
            }

            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            a.remove();

            window.URL.revokeObjectURL(url);

        } catch (error) {
            console.error("Download error:", error);
            Swal.fire({
                title: "Attention",
                text: "Une erreur s'est produite lors du téléchargement !",
                icon: "warning"
            });
        } finally {
            setFileId(null)
        }
    };

    const handleUploadQr = async () => {
        if (selectedFiles.length == 0) {
            setErrorGenerate("Vous devez upload au moins un fichier !")
            return
        }
        setIsModalGenerationOpen(false)
        try {
            setErrorGenerate('')
            setLoadingActions(true)
            const id = Number(idDemande)
            const fd = new FormData()
            selectedFiles.forEach((file) => {
                fd.append("qrCodes", file.file);
            });
            fd.append('userId', Number(userId))
            fd.append('commentaire', commentaireGenerator)
            await demandeData.uploadDemandeQr(id, fd)

            Swal.fire({
                title: "Succès",
                text: "QR Code(s) généré(s) avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de génération : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la génération !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleDownloadFiles = async () => {
        try {
            setLoadingDownload(true)
            const response = await demandeData.downloadQrCodes(idDemande, idGeneration);

            const url = window.URL.createObjectURL(response.data);

            const a = document.createElement("a");
            a.href = url;

            // Extract filename from headers if backend sends it
            const fileName = `qr_codes_${idDemande}_${idGeneration}.zip`;

            a.download = fileName;
            document.body.appendChild(a);
            a.click();
            a.remove();

            window.URL.revokeObjectURL(url);

        } catch (error) {
            console.error("Download error:", error);
            Swal.fire({
                title: "Attention",
                text: "Une erreur s'est produite lors du téléchargement !",
                icon: "warning"
            });
        } finally {
            setLoadingDownload(false)
        }
    }

    const handleImpressionQr = async () => {
        setIsModalImpressionOpen(false)
        try {
            setLoadingActions(true)
            const payload = {
                userId,
                commentaire: commentaireImpression,
            }

            await demandeData.impressionDemandeQr(idDemande, idGeneration, payload)
            Swal.fire({
                title: "Succès",
                text: "Impression confirmée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de confirmation d'impression : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la confirmation !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleClearLivraison = () => {
        signatureLivraison.clear()
    }

    const handleClearReception = () => {
        signatureReception.clear()
    }

    const handleLivraisonQr = async () => {
        if (signatureLivraison.isEmpty()) {
            setErrorSignLivraison('Vous devez signer pour valider !')
            return;
        }
        setIsModalLivraisonOpen(false)
        try {
            setLoadingActions(true)
            const sign = signatureLivraison.toDataURL('image/png')
            const fd = new FormData();
            if (sign) {
                const blob = await fetch(sign).then(res => res.blob());
                fd.append('signature', blob, 'signature.png');
            }
            fd.append('userId', userId)
            fd.append('commentaire', commentaireLivraison)

            await demandeData.livraisonDemandeQr(idDemande, fd)

            Swal.fire({
                title: "Succès",
                text: "Livraison éffectuée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de livraison : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la livraison !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleReceptionQr = async () => {
        if (signatureReception.isEmpty()) {
            setErrorSignReception('Vous devez signer pour valider !')
            return;
        }
        setIsModalReceptionOpen(false)
        try {
            setLoadingActions(true)
            const sign = signatureReception.toDataURL('image/png')
            const fd = new FormData();
            if (sign) {
                const blob = await fetch(sign).then(res => res.blob());
                fd.append('signature', blob, 'signature.png');
            }
            fd.append('userId', userId)
            fd.append('commentaire', commentaireReception)

            await demandeData.receptionDemandeQr(idDemande, idLivraison, fd)

            Swal.fire({
                title: "Succès",
                text: "Réception enregistrée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de la réception : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la réception !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleCancelDemande = async () => {
        if (!messageCancel) {
            setErrorCancel("Vous devez laisser un commentaire pour l'annulation !")
            return;
        }
        setErrorCancel('')
        setIsModalCancelOpen(false)
        try {
            const payload = {
                userId,
                messageCancel,
            }
            setLoadingActions(true)
            await demandeData.cancelDemandeQr(idDemande, payload)
            Swal.fire({
                title: "Succès",
                text: "Demande annulée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur d'annulation : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de l'annulation !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleRegLivraisonQr = async () => {
        if (signatureLivraison.isEmpty()) {
            setErrorSignLivraison('Vous devez signer pour valider !')
            return;
        }
        if (!dateLivraisonReg) {
            setErrorSignLivraison('Vous devez sélectionner une date de livraison !')
            return;
        }
        setIsModalRegLivraisonOpen(false)
        try {
            setLoadingActions(true)
            const sign = signatureLivraison.toDataURL('image/png')
            const fd = new FormData();
            if (sign) {
                const blob = await fetch(sign).then(res => res.blob());
                fd.append('signature', blob, 'signature.png');
            }
            fd.append('userId', userId)
            fd.append('date_livraison', new Date(dateLivraisonReg))
            fd.append('commentaire', commentaireLivraison)

            await demandeData.regularisationLivraisonDemandeQr(idDemande, fd)

            Swal.fire({
                title: "Succès",
                text: "Livraison régularisée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de livraison : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la livraison !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleRegReceptionQr = async () => {
        if (signatureReception.isEmpty()) {
            setErrorSignReception('Vous devez signer pour valider !')
            return;
        }
        if (!dateReceptionReg) {
            setErrorSignReception('Vous devez sélectionner une date de réception !')
            return;
        }
        setIsModalRegReceptionOpen(false)
        try {
            setLoadingActions(true)
            const sign = signatureReception.toDataURL('image/png')
            const fd = new FormData();
            if (sign) {
                const blob = await fetch(sign).then(res => res.blob());
                fd.append('signature', blob, 'signature.png');
            }
            fd.append('userId', userId)
            fd.append('commentaire', commentaireReception)
            fd.append('date_reception', new Date(dateReceptionReg))

            await demandeData.regularisationReceptionDemandeQr(idDemande, idLivraison, fd)

            Swal.fire({
                title: "Succès",
                text: "Réception régularisée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur de la réception : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la réception !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleExtractXLSX = async () => {
        try {
            setLoadingExtract(true);

            const response = await demandeData.exportOneDemandeQrToExcel(idDemande);

            const url = window.URL.createObjectURL(
                new Blob([response.data])
            );

            const a = document.createElement("a");
            a.href = url;
            a.download = `demandeQr_${idDemande}.xlsx`;

            document.body.appendChild(a);
            a.click();

            a.remove();
            window.URL.revokeObjectURL(url);

        } catch (error) {
            console.log(error);

            Swal.fire({
                title: "Attention",
                text: "Une erreur s'est produite lors du téléchargement",
                icon: "warning"
            });

        } finally {
            setLoadingExtract(false);
        }
    };

    const handleSuspendreDemande = async () => {
        if (!messageSuspension) {
            setErrorSuspension("Vous devez laisser un commentaire pour la suspension !")
            return;
        }
        setErrorSuspension('')
        setIsModalSuspensionOpen(false)
        try {
            const payload = {
                userId,
                messageSuspension,
            }
            setLoadingActions(true)
            await demandeData.suspendreDemandeQr(idDemande, payload)
            Swal.fire({
                title: "Succès",
                text: "Demande suspendue avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur d'annulation : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de la suspension !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    const handleAnnulationSuspension = async () => {
        setIsModalAnnulationSuspensionOpen(false)
        try {
            const payload = {
                userId,
            }
            setLoadingActions(true)
            await demandeData.annulationSuspensionQr(idDemande, payload)
            Swal.fire({
                title: "Succès",
                text: "Suspension annulée avec succès !",
                icon: "success"
            })
            navigate('/toutes-les-demandes-qr')
        } catch (error) {
            console.log("Erreur d'annulation : ", error)
            Swal.fire({
                title: "Attention",
                text: "Une erreur est survenue lors de l'annulation de la suspension !",
                icon: "warning"
            })
            navigate('/toutes-les-demandes-qr')
        } finally {
            setLoadingActions(false)
        }
    }

    return (
        <>
            <PageBreadcrumb pageTitle={`Détails demande QRC ${idDemande}`} />
            <div>
                {loadingData ? (
                    <>
                        <div className="flex justify-center items-center h-full">
                            <span>Loading..</span>
                        </div>
                    </>
                ) : (
                    <>
                        <div>
                            <div className="space-y-5">
                                <div className="grid grid-cols-2 justify-between items-center">
                                    <div className="space-y-2">
                                        {isReg ? (
                                            <>
                                                <div>
                                                    <div className="">
                                                        <span className="border p-1.5 border-red-800 text-red-800 text-xs font-light">Régularisation</span>
                                                    </div>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        <div>
                                            <span className="text-sm">{`Demande du ${dateDemande}`}</span>
                                        </div>
                                        <div className="flex flex-col text-xs">
                                            <span className="underline font-light">Demandeur</span>
                                            <span>{nomDemandeur}</span>
                                        </div>
                                        {dateUpdate ? (
                                            <>
                                                <div>
                                                    <span className="text-sm">{`Dernière modification ${dateUpdate}`}</span>
                                                </div>
                                                <div className="flex flex-col text-xs">
                                                    <span className="underline font-light">Modifié par</span>
                                                    <span>{nomUpdate}</span>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {isSuspendue ? (
                                            <>
                                                <div>
                                                    <span className="text-sm text-red-600">{`Suspendue le ${dateSuspension}`}</span>
                                                </div>
                                                <div className="flex flex-col text-xs">
                                                    <span className="underline font-light text-red-700">Suspendue par</span>
                                                    <span className="">{nomSuspension}</span>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {isAnnule ? (
                                            <>
                                                <div>
                                                    <span className="text-sm">{`Annulée le ${dateAnnulation}`}</span>
                                                </div>
                                                <div className="flex flex-col text-xs">
                                                    <span className="underline font-light">Annulée par</span>
                                                    <span>{annulateur}</span>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        <div className=''>
                                            <span className={statutClass}>
                                                {statutDemande}
                                            </span>
                                        </div>
                                    </div>
                                    <div className="text-right">
                                        <div>
                                            {isReg ? (
                                                <>
                                                    <div className="grid grid-cols-2">
                                                        <div className='col-start-2 space-y-0.5'>
                                                            {isDemandeur ? (
                                                                <>
                                                                    <div>
                                                                        {loadingCancel ? (
                                                                            <>
                                                                                <div className='text-center'>
                                                                                    <span className=''>
                                                                                        <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                    </span>
                                                                                </div>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <div className="space-y-0.5">
                                                                                    {isReg ? (
                                                                                        <></>
                                                                                    ) : (
                                                                                        <>
                                                                                            <Link to={`/modifier-demande-qr/${idDemande}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                                <span className='mr-4'><i className="pi pi-pen-to-square"></i></span>
                                                                                                <span className='text-sm text-gray-700 font-medium'>Modifier la demande</span>
                                                                                            </Link>
                                                                                        </>
                                                                                    )}
                                                                                    <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                        onClick={() => {
                                                                                            setIsModalCancelOpen(true)
                                                                                        }}
                                                                                    >
                                                                                        <span className='mr-4'><i className="pi pi-times-circle"></i></span>
                                                                                        <span className='text-sm text-gray-700 font-medium'>Annuler la demande</span>
                                                                                    </button>
                                                                                </div>
                                                                            </>
                                                                        )}
                                                                    </div>
                                                                </>
                                                            ) : (
                                                                <></>
                                                            )}
                                                            {isLivreur ? (
                                                                <>
                                                                    {loadingLivraison ? (
                                                                        <>
                                                                            <div className='text-center'>
                                                                                <span className=''>
                                                                                    <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                </span>
                                                                            </div>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                onClick={() => {
                                                                                    setIsModalRegLivraisonOpen(true)
                                                                                }}>
                                                                                <span className='mr-4'><i className="pi pi-send"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Reg Livraison QR Codes</span>
                                                                            </button>
                                                                        </>
                                                                    )}
                                                                </>
                                                            ) : (
                                                                <></>
                                                            )}
                                                            {isReceveur ? (
                                                                <>
                                                                    {loadingReception ? (
                                                                        <>
                                                                            <div className='text-center'>
                                                                                <span className=''>
                                                                                    <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                </span>
                                                                            </div>
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                onClick={() => {
                                                                                    setIsModalRegReceptionOpen(true)
                                                                                }}>
                                                                                <span className='mr-4'><i className="pi pi-inbox"></i></span>
                                                                                <span className='text-sm text-gray-700 font-medium'>Reg Réception QR Codes</span>
                                                                            </button>
                                                                        </>
                                                                    )}
                                                                </>
                                                            ) : (
                                                                <></>
                                                            )}
                                                        </div>
                                                    </div>
                                                </>
                                            ) : (
                                                <div className="grid grid-cols-2">
                                                    <div className='col-start-2 space-y-0.5'>
                                                        {loadingActions ? (
                                                            <>
                                                                <div className='text-center'>
                                                                    <span className=''>
                                                                        <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                    </span>
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <>
                                                                {isDemandeur ? (
                                                                    <>
                                                                        <div>
                                                                            <div className="space-y-0.5">
                                                                                <Link to={`/modifier-demande-qr/${idDemande}`} className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'>
                                                                                    <span className='mr-4'><i className="pi pi-pen-to-square"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Modifier la demande</span>
                                                                                </Link>
                                                                                <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200 mt-1'
                                                                                    onClick={() => {
                                                                                        setIsModalCancelOpen(true)
                                                                                    }}
                                                                                >
                                                                                    <span className='mr-4'><i className="pi pi-times-circle"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Annuler la demande</span>
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                                {isGenerateur ? (
                                                                    <>
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                            onClick={() => {
                                                                                setIsModalGenerationOpen(true)
                                                                            }}>
                                                                            <span className='mr-4'><i className="pi pi-upload"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Upload QR Codes</span>
                                                                        </button>
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                            onClick={() => {
                                                                                setIsModalSuspensionOpen(true)
                                                                            }}>
                                                                            <span className='mr-4'><i className="pi pi-stop-circle"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Suspendre Demande</span>
                                                                        </button>
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                                {isUploaded ? (
                                                                    <>
                                                                        {loadingDownload ? (
                                                                            <>
                                                                                <div className='text-center'>
                                                                                    <span className=''>
                                                                                        <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                    </span>
                                                                                </div>
                                                                            </>
                                                                        ) : (
                                                                            <>
                                                                                <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                    onClick={handleDownloadFiles}>
                                                                                    <span className='mr-4'><i className="pi pi-download"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Télécharger QR Codes</span>
                                                                                </button>
                                                                            </>
                                                                        )}
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                    </>
                                                                )}
                                                                {isImprimeur ? (
                                                                    <>
                                                                        <div>
                                                                            <div className="space-y-0.5">
                                                                                <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                    onClick={() => {
                                                                                        setIsModalImpressionOpen(true)
                                                                                    }}>
                                                                                    <span className='mr-4'><i className="pi pi-print"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Confirmer Impression</span>
                                                                                </button>
                                                                                <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                    onClick={() => {
                                                                                        setIsModalReturnFilesOpen(true)
                                                                                    }}>
                                                                                    <span className='mr-4'><i className="pi pi-exclamation-triangle"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Retourner QR Codes</span>
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                                {isLivreur ? (
                                                                    <>
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                            onClick={() => {
                                                                                setIsModalLivraisonOpen(true)
                                                                            }}>
                                                                            <span className='mr-4'><i className="pi pi-send"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Livraison QR Codes</span>
                                                                        </button>
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                                {isReceveur ? (
                                                                    <>
                                                                        <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                            onClick={() => {
                                                                                setIsModalReceptionOpen(true)
                                                                            }}>
                                                                            <span className='mr-4'><i className="pi pi-inbox"></i></span>
                                                                            <span className='text-sm text-gray-700 font-medium'>Réception QR Codes</span>
                                                                        </button>
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                                {isSuspendue ? (
                                                                    <>
                                                                        {isSuspendeur ? (
                                                                            <>
                                                                                <button className='bg-gray-100 rounded py-3 px-5 h-8 w-full flex items-center hover:bg-gray-200'
                                                                                    onClick={() => {
                                                                                        setIsModalAnnulationSuspensionOpen(true)
                                                                                    }}>
                                                                                    <span className='mr-4'><i className="pi pi-lock-open"></i></span>
                                                                                    <span className='text-sm text-gray-700 font-medium'>Annuler Suspension</span>
                                                                                </button>
                                                                            </>
                                                                        ) : (
                                                                            <></>
                                                                        )}
                                                                    </>
                                                                ) : (
                                                                    <></>
                                                                )}
                                                            </>
                                                        )}
                                                    </div>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </div>
                                <div>
                                    <div className="space-y-3">
                                        {isReg ? (
                                            <>
                                                <div>
                                                    <div>
                                                        {commentaireRegularisateur ? (
                                                            <>
                                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                                        <span className='text-sm mr-2'>Commentaire régularisation</span>
                                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                                    </div>
                                                                    <p className='text-sm text-blue-500 text-left'>{commentaireDemandeur}</p>
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <></>
                                                        )}
                                                    </div>
                                                    <div>
                                                        {regularisateurFiles.length > 0 ? (
                                                            <>
                                                                <div>
                                                                    <span className="text-xs text-gray-500">Pièce(s) jointe(s) régularisation</span>
                                                                </div>
                                                                <div className='grid grid-cols-6 text-xs gap-1'>
                                                                    {regularisateurFiles.map((file) => {
                                                                        let icon = 'pi pi-file'
                                                                        let fileClass = 'flex items-center justify-between bg-gray-300 rounded p-0.5'
                                                                        if (file.path.endsWith('.pdf')) {
                                                                            icon = 'pi pi-file-pdf'
                                                                            fileClass = 'flex items-center justify-between bg-red-100 text-red-500 rounded p-0.5'
                                                                        } else if (file.path.endsWith('.docx')) {
                                                                            icon = 'pi pi-file-word'
                                                                            fileClass = 'flex items-center justify-between bg-blue-100 text-blue-600 rounded p-0.5'
                                                                        } else if (file.path.endsWith('.xlsx')) {
                                                                            icon = 'pi pi-file-excel'
                                                                            fileClass = 'flex items-center justify-between bg-green-100 text-green-600 rounded p-0.5'
                                                                        }
                                                                        return (
                                                                            <>
                                                                                {fileId == file.id ? (
                                                                                    <>
                                                                                        <div className='text-center'>
                                                                                            <span className='mx-1'>
                                                                                                <ProgressSpinner style={{ width: '15px', height: '15px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                            </span>
                                                                                        </div>
                                                                                    </>
                                                                                ) : (
                                                                                    <button key={file.id} className={fileClass} style={{ fontSize: '8px' }} onClick={() => handleSingleFile(file.id)}>
                                                                                        <i className={icon}></i>
                                                                                        <span className=''>{file.filename}</span>
                                                                                    </button>
                                                                                )}
                                                                            </>
                                                                        )
                                                                    })}
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <></>
                                                        )}
                                                    </div>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireDemandeur ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire demandeur</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireDemandeur}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        <div>
                                            {demandeurFiles.length > 0 ? (
                                                <>
                                                    <div>
                                                        <span className="text-xs text-gray-500">Pièce(s) jointe(s) demandeur</span>
                                                    </div>
                                                    <div className='grid grid-cols-6 text-xs gap-1'>
                                                        {demandeurFiles.map((file) => {
                                                            let icon = 'pi pi-file'
                                                            let fileClass = 'flex items-center justify-between bg-gray-300 rounded p-0.5'
                                                            if (file.path.endsWith('.pdf')) {
                                                                icon = 'pi pi-file-pdf'
                                                                fileClass = 'flex items-center justify-between bg-red-100 text-red-500 rounded p-0.5'
                                                            } else if (file.path.endsWith('.docx')) {
                                                                icon = 'pi pi-file-word'
                                                                fileClass = 'flex items-center justify-between bg-blue-100 text-blue-600 rounded p-0.5'
                                                            } else if (file.path.endsWith('.xlsx')) {
                                                                icon = 'pi pi-file-excel'
                                                                fileClass = 'flex items-center justify-between bg-green-100 text-green-600 rounded p-0.5'
                                                            }
                                                            return (
                                                                <>
                                                                    {fileId == file.id ? (
                                                                        <>
                                                                            <div className='text-center'>
                                                                                <span className='mx-1'>
                                                                                    <ProgressSpinner style={{ width: '15px', height: '15px' }} strokeWidth="8" animationDuration=".5s" />
                                                                                </span>
                                                                            </div>
                                                                        </>
                                                                    ) : (
                                                                        <button key={file.id} className={fileClass} style={{ fontSize: '8px' }} onClick={() => handleSingleFile(file.id)}>
                                                                            <i className={icon}></i>
                                                                            <span className=''>{file.filename}</span>
                                                                        </button>
                                                                    )}
                                                                </>
                                                            )
                                                        })}
                                                    </div>
                                                </>
                                            ) : (
                                                <></>
                                            )}
                                        </div>
                                        {commentaireGenerateur ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire générateur</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireGenerateur}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireImprimeur ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire imprimeur</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireImprimeur}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireLivreur ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire livreur</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireLivreur}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireReceveur ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire receveur</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireReceveur}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireAnnulation ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire Annulation</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireAnnulation}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                        {commentaireSuspension ? (
                                            <>
                                                <div className='overflow-hidden pt-2 p-6 rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]'>
                                                    <div className='mb-6 pb-2 w-full border-b text-left'>
                                                        <span className='text-sm mr-2'>Commentaire Suspension</span>
                                                        <span className='text-sm'><i className="pi pi-comment"></i></span>
                                                    </div>
                                                    <p className='text-sm text-blue-500 text-left'>{commentaireSuspension}</p>
                                                </div>
                                            </>
                                        ) : (
                                            <></>
                                        )}
                                    </div>
                                </div>
                                <div>
                                    <div>
                                        <div className="overflow-hidden rounded-xl border border-gray-200 bg-white dark:border-white/[0.05] dark:bg-white/[0.03]">
                                            <div className="flex justify-between p-4 pb-0">
                                                <div className='text-xs text-gray-600 flex space-x-4 font-semibold'>
                                                    <span>Nombre élément : {totalListe}</span>
                                                    <span>Total Marchand : {totalMarchand}</span>
                                                    <span>Total QR Code : {totalQr}</span>
                                                </div>
                                                <div>
                                                    {loadingExtract ?
                                                        (
                                                            <>
                                                                <span className='flex items-center justify-center'>
                                                                    <ProgressSpinner style={{ width: '20px', height: '20px' }} strokeWidth="8" animationDuration=".5s" />
                                                                </span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <button className="flex items-center text-red-600 justify-center rounded-full h-4 w-4 p-4 hover:text-white hover:bg-gray-dark hover:border-black transition-colors"
                                                                    onClick={handleExtractXLSX}>
                                                                    <span className="">
                                                                        <i className="pi pi-download"></i>
                                                                    </span>
                                                                </button>
                                                            </>
                                                        )
                                                    }
                                                </div>
                                            </div>
                                            <div className="max-w-full overflow-x-auto">
                                                <Table>
                                                    {/* Table Header */}
                                                    <TableHeader className="border-b border-gray-100 dark:border-white/[0.05]">
                                                        <TableRow>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Index
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Type QR
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Format
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Chaîne
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Point Marchand
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Nbre TPE(s)
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Nbre de copie(s)
                                                            </TableCell>
                                                            <TableCell
                                                                isHeader
                                                                className="px-5 py-3 font-medium text-gray-500 text-start text-theme-xs dark:text-gray-400">
                                                                Total QR
                                                            </TableCell>
                                                        </TableRow>
                                                    </TableHeader>
                                                    {/* Table Body */}
                                                    <TableBody className="divide-y divide-gray-100 dark:divide-white/[0.05]">
                                                        {listeDemande.map((item, index) => (
                                                            <TableRow>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {index + 1}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.typeQr}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.format}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.chaine}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.pointMarchand}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.quantiteTerminal}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.nbreCopie}
                                                                </TableCell>
                                                                <TableCell className="px-4 py-3 text-gray-500 text-start text-theme-sm dark:text-gray-400">
                                                                    {item.quantiteQr}
                                                                </TableCell>
                                                            </TableRow>
                                                        ))}
                                                    </TableBody>
                                                </Table>
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </>
                )}
            </div>
            <Modal isOpen={isModalGenerationOpen} onClose={() => setIsModalGenerationOpen(false)} className="p-4 max-w-md">
                <div className="space-y-3">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium">Upload</span>
                    </div>
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={commentaireGenerator}
                            onChange={(value) => setCommentaireGenerator(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div className="flex flex-col">
                        <span className="text-xs">
                            Total Caisse: <span className="font-semibold">{totalCaisse}</span>
                        </span>
                        <span className="text-xs">
                            Total QR Codes files uploaded: <span className="font-semibold">{totalPDFPages}</span>
                        </span>
                    </div>
                    <div>
                        {loadingUpload ? (
                            <>
                                <div className='text-center text-xs'>
                                    <span>Chargement en cours...</span>
                                </div>
                            </>
                        ) : (
                            <>
                                <div>
                                    <Label>Importer des fichiers <span className="text-red-700">*</span></Label>
                                    <div
                                        {...getRootProps()}
                                        className="border-2 border-dashed p-2 rounded-lg text-center cursor-pointer"
                                    >
                                        <input {...getInputProps()} />
                                        <p className="text-xs">Faites glisser les fichiers ici, ou cliquer pour les sélectionner.</p>
                                    </div>
                                    <div className="max-h-38 overflow-y-auto">
                                        {selectedFiles.length > 0 ? (
                                            <div className="mt-3">
                                                {selectedFiles.map((selectedFile, index) => (
                                                    <div key={index} className="bg-gray-100 px-1 flex justify-between items-center rounded-sm my-1">
                                                        <span>
                                                            <i className="pi pi-file-check"></i>
                                                        </span>
                                                        <span className=" text-center" style={{ fontSize: '9px' }}>
                                                            {selectedFile.file.name}
                                                        </span>
                                                        <button onClick={() => handleDeleteFile(index)}>
                                                            <span className="text-error-600"><i className="pi pi-times"></i></span>
                                                        </button>
                                                    </div>
                                                ))}
                                            </div>
                                        ) : (
                                            <></>
                                        )}
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                    <div className="text-center">
                        <span className="text-error-500 text-xs">
                            {errorGenerate}
                        </span>
                    </div>
                    <div>
                        <div className="w-full flex justify-center items-center">
                            <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                onClick={handleUploadQr}
                            >
                                Valider
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalImpressionOpen} onClose={() => setIsModalImpressionOpen(false)} className="p-4 max-w-md">
                <div className="space-y-5">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium">Impression</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Confirmer l'impression des QR Codes</span>
                    </div>
                    <div>
                        <Label>Commentaire</Label>
                        <TextArea
                            value={commentaireImpression}
                            onChange={(value) => setCommentaireImpression(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div className="flex flex-col">
                        <span className="text-xs">
                            Total QR Codes demandés: <span className="font-semibold">{totalQr}</span>
                        </span>
                    </div>
                    <div>
                        <div className="w-full flex justify-center items-center">
                            <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                onClick={handleImpressionQr}
                            >
                                Valider
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalReturnFilesOpen} onClose={() => setIsModalReturnFilesOpen(false)} className="p-4 max-w-md">
                <div className="space-y-5">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-red-200 text-red-500 font-medium">Retourner</span>
                    </div>
                    <div className="text-center text-sm font-medium">
                        <span>Donnez la raison du retour des QR Codes</span>
                    </div>
                    <div>
                        <Label>Commentaire <span className="text-red-700">*</span></Label>
                        <TextArea
                            value={commentaireReturnFiles}
                            onChange={(value) => setCommentaireReturnFiles(value)}
                            rows={3}
                            placeholder="Ajoutez un commentaire"
                        />
                    </div>
                    <div>
                        <div className="w-full flex justify-center items-center">
                            <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                onClick={''}
                            >
                                Retourner
                            </button>
                        </div>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalLivraisonOpen} onClose={() => setIsModalLivraisonOpen(false)} className="p-4 max-w-md">
                <div className='p-1'>
                    <div className="w-full text-center mb-3">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium text-sm">Livraison</span>
                    </div>
                    <div className='text-center mb-3 text-xs'>
                        <span>Signez manuellement pour valider la livraison</span>
                    </div>
                    <div className='flex flex-col justify-center items-center'>
                        <SignatureCanvas
                            ref={data => setSignatureLivraison(data)}
                            canvasProps={{ width: 300, height: 150, className: 'sigCanvas border border-gray-300 rounded' }}
                        />
                        <div className='w-full mt-3'>
                            <Label>Commentaire</Label>
                            <TextArea
                                value={commentaireLivraison}
                                onChange={(value) => setCommentaireLivraison(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>
                        <div className='w-full mt-6 flex justify-center items-center'>
                            <button
                                onClick={handleClearLivraison}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Clear
                            </button>
                            <button
                                onClick={handleLivraisonQr}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Valider
                            </button>
                        </div>
                    </div>
                    <div className="text-center">
                        <span className="text-error-500 text-xs">
                            {errorSignLivraison}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalReceptionOpen} onClose={() => setIsModalReceptionOpen(false)} className="p-4 max-w-md">
                <div className='p-1'>
                    <div className="w-full text-center mb-3">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium text-sm">Réception</span>
                    </div>
                    <div className='text-center mb-3 text-xs'>
                        <span>Signez manuellement pour valider la réception</span>
                    </div>
                    <div className='flex flex-col justify-center items-center'>
                        <SignatureCanvas
                            ref={data => setSignatureReception(data)}
                            canvasProps={{ width: 300, height: 150, className: 'sigCanvas border border-gray-300 rounded' }}
                        />
                        <div className='w-full mt-3'>
                            <Label>Commentaire</Label>
                            <TextArea
                                value={commentaireReception}
                                onChange={(value) => setCommentaireReception(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>
                        <div className='w-full mt-6 flex justify-center items-center'>
                            <button
                                onClick={handleClearReception}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Clear
                            </button>
                            <button
                                onClick={handleReceptionQr}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Valider
                            </button>
                        </div>
                    </div>
                    <div className="text-center">
                        <span className="text-error-500 text-xs">
                            {errorSignReception}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalCancelOpen} onClose={() => setIsModalCancelOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-black text-white font-medium">Annuler</span>
                    </div>
                    <div className="text-center text-sm font-medium flex flex-col">
                        <span>Êtes-vous sûr de vouloir annuler cette demande ?</span>
                        <span>Cette action est définitive.</span>
                    </div>
                    <div>
                        <div className='w-full mt-3'>
                            <Label>Commentaire <span className="text-red-700">*</span></Label>
                            <TextArea
                                value={messageCancel}
                                onChange={(value) => setMessageCancel(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-red-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalCancelOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleCancelDemande}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                    <div className="text-center">
                        <span className="text-error-600 font-medium text-sm">
                            {errorCancel}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalRegLivraisonOpen} onClose={() => setIsModalRegLivraisonOpen(false)} className="p-4 max-w-md">
                <div className='p-1'>
                    <div className="w-full text-center mb-3">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium text-sm">Livraison</span>
                    </div>
                    <div className='text-center mb-3 text-xs'>
                        <span>Signez manuellement pour valider la livraison</span>
                    </div>
                    <div className='flex flex-col justify-center items-center space-y-3'>
                        <SignatureCanvas
                            ref={data => setSignatureLivraison(data)}
                            canvasProps={{ width: 300, height: 150, className: 'sigCanvas border border-gray-300 rounded' }}
                        />
                        <div className='w-full'>
                            <Label>Date Livraison <span className="text-red-700">*</span></Label>
                            <Calendar
                                value={dateLivraisonReg}
                                locale="fr"
                                onChange={(e) => setDateLivraisonReg(e.value)}
                                dateFormat="dd/mm/yy"
                                placeholder="dd/mm/yyyy"
                                maxDate={new Date()}
                                minDate={new Date(dateDemandeReg)}
                                className="w-full"
                                style={{ fontSize: '2px' }}
                            />
                        </div>
                        <div className='w-full'>
                            <Label>Commentaire</Label>
                            <TextArea
                                value={commentaireLivraison}
                                onChange={(value) => setCommentaireLivraison(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>

                        <div className='w-full flex justify-center items-center'>
                            <button
                                onClick={handleClearLivraison}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Clear
                            </button>
                            <button
                                onClick={handleRegLivraisonQr}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Valider
                            </button>
                        </div>
                    </div>

                    <div className="text-center">
                        <span className="text-error-500 text-xs">
                            {errorSignLivraison}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalRegReceptionOpen} onClose={() => setIsModalRegReceptionOpen(false)} className="p-4 max-w-md">
                <div className='p-1'>
                    <div className="w-full text-center mb-3">
                        <span className="p-3 rounded bg-blue-200 text-blue-500 font-medium text-sm">Réception</span>
                    </div>
                    <div className='text-center mb-3 text-xs'>
                        <span>Signez manuellement pour valider la réception</span>
                    </div>
                    <div className='flex flex-col justify-center items-center space-y-3'>
                        <SignatureCanvas
                            ref={data => setSignatureReception(data)}
                            canvasProps={{ width: 300, height: 150, className: 'sigCanvas border border-gray-300 rounded' }}
                        />
                        <div className='w-full'>
                            <Label>Date Réception <span className="text-red-700">*</span></Label>
                            <Calendar
                                value={dateReceptionReg}
                                locale="fr"
                                onChange={(e) => setDateReceptionReg(e.value)}
                                dateFormat="dd/mm/yy"
                                placeholder="dd/mm/yyyy"
                                maxDate={new Date()}
                                minDate={new Date(dateLivraisonReg)}
                                className="w-full"
                                style={{ fontSize: '2px' }}
                            />
                        </div>
                        <div className='w-full'>
                            <Label>Commentaire</Label>
                            <TextArea
                                value={commentaireReception}
                                onChange={(value) => setCommentaireReception(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>

                        <div className='w-full flex justify-center items-center'>
                            <button
                                onClick={handleClearReception}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Clear
                            </button>
                            <button
                                onClick={handleRegReceptionQr}
                                className='w-1/4 mx-3 bg-green-400 rounded-2xl h-10 flex justify-center items-center'>
                                Valider
                            </button>
                        </div>
                    </div>

                    <div className="text-center">
                        <span className="text-error-500 text-xs">
                            {errorSignReception}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalSuspensionOpen} onClose={() => setIsModalSuspensionOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-black text-white font-medium">Suspendre</span>
                    </div>
                    <div className="text-center text-sm font-medium flex flex-col">
                        <span>Êtes-vous sûr de vouloir suspendre cette demande ?</span>
                    </div>
                    <div>
                        <div className='w-full mt-3'>
                            <Label>Commentaire <span className="text-red-700">*</span></Label>
                            <TextArea
                                value={messageSuspension}
                                onChange={(value) => setMessageSuspension(value)}
                                rows={4}
                                placeholder="Ajoutez un commentaire"
                            />
                        </div>
                    </div>
                    <div>
                        <div className="flex justify-between">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-red-400 p-2 rounded-2xl"
                                    onClick={() => setIsModalSuspensionOpen(false)}
                                >
                                    Non
                                </button>
                            </div>
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleSuspendreDemande}
                                >
                                    Oui
                                </button>
                            </div>
                        </div>
                    </div>
                    <div className="text-center">
                        <span className="text-error-600 font-medium text-sm">
                            {errorSuspension}
                        </span>
                    </div>
                </div>
            </Modal>
            <Modal isOpen={isModalAnnulationSuspensionOpen} onClose={() => setIsModalAnnulationSuspensionOpen(false)} className="p-4 max-w-md">
                <div className="space-y-7">
                    <div className="w-full text-center">
                        <span className="p-3 rounded bg-black text-white font-medium">Annuler Suspension</span>
                    </div>
                    <div className="text-center text-sm font-medium flex flex-col">
                        <span>Annuler la suspension de cette demande ?</span>
                    </div>
                    <div>
                        <div className="flex justify-center">
                            <div className="w-full flex justify-center items-center">
                                <button className="w-1/2 flex items-center justify-center bg-green-400 p-2 rounded-2xl"
                                    onClick={handleAnnulationSuspension}
                                >
                                    Confirmer
                                </button>
                            </div>
                        </div>
                    </div>
                    <div className="text-center">
                        <span className="text-error-600 font-medium text-sm">
                            {errorSuspension}
                        </span>
                    </div>
                </div>
            </Modal>
        </>
    )
}