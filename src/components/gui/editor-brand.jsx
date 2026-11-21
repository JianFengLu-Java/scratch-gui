import React from 'react';
import AlertDialog from '../modal/alert-dialog.jsx';
import {APP_NAME} from '../../lib/brand';
import planetBrandMark from '../../assets/brand/planet-mark.svg';
import styles from './editor-brand.css';

const EditorBrand = () => {
    const [confirming, setConfirming] = React.useState(false);
    return (
        <React.Fragment>
            <button
                aria-label={`${APP_NAME}，返回首页`}
                className={styles.brand}
                data-guide-target="home"
                title="返回编程宇宙首页"
                type="button"
                onClick={() => setConfirming(true)}
            >
                <img alt="" className={styles.logo} draggable={false} src={planetBrandMark} />
            </button>
            <AlertDialog
                cancelLabel="继续创作"
                confirmLabel="确定返回"
                description="确定要离开编辑器并返回编程宇宙首页吗？未保存的修改可能会丢失。"
                isOpen={confirming}
                title="返回首页？"
                onCancel={() => setConfirming(false)}
                onConfirm={() => window.location.assign('/')}
            />
        </React.Fragment>
    );
};

export default EditorBrand;
